/**
 * 存储层：node:sqlite（零原生依赖）。
 * 表：providers / provider_models / quota / health / events / usage
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type {
  Provider, ProviderState, ProviderType, PoolModel, Tier,
  QuotaEntry, HealthRecord, RouterEvent, ProviderKeyRecord, ProviderKeyState,
} from '../types.js';

export class Store {
  readonly db: DatabaseSync;
  readonly dataDir: string;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    mkdirSync(dataDir, { recursive: true });
    this.db = new DatabaseSync(join(dataDir, 'freepool.db'));
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS providers (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        name TEXT NOT NULL,
        base_url TEXT NOT NULL,
        api_key_enc TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'available',
        state_reason TEXT NOT NULL DEFAULT '',
        rpm_limit INTEGER NOT NULL DEFAULT 60,
        tpm_limit INTEGER NOT NULL DEFAULT 50000,
        cooldown_ms INTEGER NOT NULL DEFAULT 30000,
        first_byte_timeout_ms INTEGER NOT NULL DEFAULT 15000,
        free_only_mode INTEGER NOT NULL DEFAULT 1,
        cooling_until INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS provider_models (
        id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        alias TEXT NOT NULL,
        model_code TEXT NOT NULL,
        tier TEXT NOT NULL DEFAULT 'T2',
        enabled INTEGER NOT NULL DEFAULT 1,
        UNIQUE(provider_id, model_code)
      );
      CREATE TABLE IF NOT EXISTS quota (
        provider_id TEXT PRIMARY KEY,
        remaining_tokens INTEGER,
        granted_tokens INTEGER NOT NULL DEFAULT 0,
        refresh_cadence TEXT NOT NULL DEFAULT 'none',
        daily_refresh_time TEXT NOT NULL DEFAULT '00:00',
        expires_at TEXT,
        safety_margin_tokens INTEGER NOT NULL DEFAULT 4096,
        source TEXT NOT NULL DEFAULT 'local_estimate',
        last_calibrated_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS health (
        provider_id TEXT PRIMARY KEY,
        ewma_ttft_ms REAL,
        success_count_24h INTEGER NOT NULL DEFAULT 0,
        fail_count_24h INTEGER NOT NULL DEFAULT 0,
        probation_remaining INTEGER NOT NULL DEFAULT 5,
        updated_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        kind TEXT NOT NULL,
        provider_id TEXT,
        from_provider TEXT,
        to_provider TEXT,
        reason_code TEXT,
        switch_ms INTEGER,
        detail TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        provider_id TEXT NOT NULL,
        alias TEXT NOT NULL,
        model_code TEXT NOT NULL,
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        ok INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS idx_usage_ts ON usage(ts);
      CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);
      CREATE TABLE IF NOT EXISTS provider_keys (
        id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        key_enc TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'active',
        state_reason TEXT NOT NULL DEFAULT '',
        cooling_until INTEGER,
        last_used_at INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_provider_keys_pid ON provider_keys(provider_id);
    `);
  }

  // ---------- providers ----------
  rowToProvider(r: Record<string, unknown>): Provider {
    return {
      id: r.id as string,
      type: r.type as ProviderType,
      name: r.name as string,
      baseUrl: r.base_url as string,
      apiKeyEnc: r.api_key_enc as string,
      state: r.state as ProviderState,
      stateReason: r.state_reason as string,
      rpmLimit: r.rpm_limit as number,
      tpmLimit: r.tpm_limit as number,
      cooldownMs: r.cooldown_ms as number,
      firstByteTimeoutMs: r.first_byte_timeout_ms as number,
      freeOnlyMode: r.free_only_mode === 1,
      coolingUntil: (r.cooling_until as number | null) ?? null,
      createdAt: r.created_at as number,
      updatedAt: r.updated_at as number,
    };
  }

  insertProvider(p: Provider): void {
    this.db.prepare(`
      INSERT INTO providers (id, type, name, base_url, api_key_enc, state, state_reason,
        rpm_limit, tpm_limit, cooldown_ms, first_byte_timeout_ms, free_only_mode,
        cooling_until, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      p.id, p.type, p.name, p.baseUrl, p.apiKeyEnc, p.state, p.stateReason,
      p.rpmLimit, p.tpmLimit, p.cooldownMs, p.firstByteTimeoutMs, p.freeOnlyMode ? 1 : 0,
      p.coolingUntil, p.createdAt, p.updatedAt,
    );
  }

  listProviders(): Provider[] {
    return this.db.prepare('SELECT * FROM providers').all()
      .map((r) => this.rowToProvider(r as Record<string, unknown>));
  }

  getProvider(id: string): Provider | null {
    const r = this.db.prepare('SELECT * FROM providers WHERE id = ?').get(id);
    return r ? this.rowToProvider(r as Record<string, unknown>) : null;
  }

  updateProviderState(id: string, state: ProviderState, reason: string, coolingUntil: number | null = null): void {
    this.db.prepare(
      'UPDATE providers SET state = ?, state_reason = ?, cooling_until = ?, updated_at = ? WHERE id = ?',
    ).run(state, reason, coolingUntil, Date.now(), id);
  }

  updateProviderFields(id: string, fields: Partial<Pick<Provider, 'name' | 'baseUrl' | 'freeOnlyMode' | 'firstByteTimeoutMs' | 'cooldownMs'>>): void {
    const sets: string[] = ['updated_at = ?'];
    const vals: Array<string | number | null> = [Date.now()];
    if (fields.name !== undefined) { sets.push('name = ?'); vals.push(fields.name); }
    if (fields.baseUrl !== undefined) { sets.push('base_url = ?'); vals.push(fields.baseUrl); }
    if (fields.freeOnlyMode !== undefined) { sets.push('free_only_mode = ?'); vals.push(fields.freeOnlyMode ? 1 : 0); }
    if (fields.firstByteTimeoutMs !== undefined) { sets.push('first_byte_timeout_ms = ?'); vals.push(fields.firstByteTimeoutMs); }
    if (fields.cooldownMs !== undefined) { sets.push('cooldown_ms = ?'); vals.push(fields.cooldownMs); }
    vals.push(id);
    this.db.prepare(`UPDATE providers SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  }

  deleteProvider(id: string): void {
    this.db.prepare('DELETE FROM providers WHERE id = ?').run(id);
    this.db.prepare('DELETE FROM provider_models WHERE provider_id = ?').run(id);
    this.db.prepare('DELETE FROM quota WHERE provider_id = ?').run(id);
    this.db.prepare('DELETE FROM health WHERE provider_id = ?').run(id);
    this.db.prepare('DELETE FROM provider_keys WHERE provider_id = ?').run(id);
  }

  // ---------- provider keys（P1 Key 池） ----------
  private rowToKey(r: Record<string, unknown>): ProviderKeyRecord {
    return {
      id: r.id as string,
      providerId: r.provider_id as string,
      keyEnc: r.key_enc as string,
      state: r.state as ProviderKeyState,
      stateReason: r.state_reason as string,
      coolingUntil: (r.cooling_until as number | null) ?? null,
      lastUsedAt: r.last_used_at as number,
      createdAt: r.created_at as number,
      updatedAt: r.updated_at as number,
    };
  }

  insertProviderKey(k: ProviderKeyRecord): void {
    this.db.prepare(`
      INSERT INTO provider_keys (id, provider_id, key_enc, state, state_reason, cooling_until, last_used_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(k.id, k.providerId, k.keyEnc, k.state, k.stateReason, k.coolingUntil, k.lastUsedAt, k.createdAt, k.updatedAt);
  }

  listProviderKeys(providerId: string): ProviderKeyRecord[] {
    return this.db.prepare(
      'SELECT * FROM provider_keys WHERE provider_id = ? ORDER BY last_used_at ASC, created_at ASC',
    ).all(providerId).map((r) => this.rowToKey(r as Record<string, unknown>));
  }

  updateProviderKeyState(id: string, state: ProviderKeyState, reason: string, coolingUntil: number | null = null): void {
    this.db.prepare(
      'UPDATE provider_keys SET state = ?, state_reason = ?, cooling_until = ?, updated_at = ? WHERE id = ?',
    ).run(state, reason, coolingUntil, Date.now(), id);
  }

  /** 惰性恢复：cooling_until 已过的 Key 回 active（读路径自愈，不阻塞） */
  private recoverCoolingKeys(providerId: string): void {
    this.db.prepare(
      "UPDATE provider_keys SET state = 'active', state_reason = '冷却结束自动恢复', cooling_until = NULL, updated_at = ? " +
      "WHERE provider_id = ? AND state = 'cooling' AND cooling_until IS NOT NULL AND cooling_until <= ?",
    ).run(Date.now(), providerId, Date.now());
  }

  /** 轮询取 Key：最久未用优先；无 Key 池记录或全不可用 → null（调用方回退 provider.apiKeyEnc 主 Key） */
  pickProviderKey(providerId: string): ProviderKeyRecord | null {
    this.recoverCoolingKeys(providerId);
    const rows = this.db.prepare(
      "SELECT * FROM provider_keys WHERE provider_id = ? AND state = 'active' ORDER BY last_used_at ASC, created_at ASC LIMIT 1",
    ).all(providerId);
    if (rows.length === 0) return null;
    const k = this.rowToKey(rows[0] as Record<string, unknown>);
    this.db.prepare('UPDATE provider_keys SET last_used_at = ?, updated_at = ? WHERE id = ?')
      .run(Date.now(), Date.now(), k.id);
    return k;
  }

  /** 可用（active）Key 数量；0 = 无 Key 池，走主 Key */
  countActiveKeys(providerId: string): number {
    this.recoverCoolingKeys(providerId);
    const r = this.db.prepare(
      "SELECT COUNT(*) AS c FROM provider_keys WHERE provider_id = ? AND state = 'active'",
    ).get(providerId) as { c: number };
    return r.c;
  }

  // ---------- models ----------
  upsertModel(m: PoolModel): void {
    this.db.prepare(`
      INSERT INTO provider_models (id, provider_id, alias, model_code, tier, enabled)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(provider_id, model_code)
      DO UPDATE SET alias = excluded.alias, tier = excluded.tier, enabled = excluded.enabled
    `).run(m.id, m.providerId, m.alias, m.modelCode, m.tier, m.enabled ? 1 : 0);
  }

  listModels(providerId?: string): PoolModel[] {
    const rows = providerId
      ? this.db.prepare('SELECT * FROM provider_models WHERE provider_id = ?').all(providerId)
      : this.db.prepare('SELECT * FROM provider_models').all();
    return rows.map((r) => {
      const x = r as Record<string, unknown>;
      return {
        id: x.id as string,
        providerId: x.provider_id as string,
        alias: x.alias as string,
        modelCode: x.model_code as string,
        tier: x.tier as Tier,
        enabled: x.enabled === 1,
      };
    });
  }

  updateModelTier(id: string, tier: Tier, enabled: boolean): void {
    this.db.prepare('UPDATE provider_models SET tier = ?, enabled = ? WHERE id = ?').run(tier, enabled ? 1 : 0, id);
  }

  // ---------- quota ----------
  getQuota(providerId: string): QuotaEntry | null {
    const r = this.db.prepare('SELECT * FROM quota WHERE provider_id = ?').get(providerId);
    if (!r) return null;
    const x = r as Record<string, unknown>;
    return {
      providerId: x.provider_id as string,
      remainingTokens: (x.remaining_tokens as number | null) ?? null,
      grantedTokens: x.granted_tokens as number,
      refreshCadence: x.refresh_cadence as QuotaEntry['refreshCadence'],
      dailyRefreshTime: x.daily_refresh_time as string,
      expiresAt: (x.expires_at as string | null) ?? null,
      safetyMarginTokens: x.safety_margin_tokens as number,
      source: x.source as QuotaEntry['source'],
      lastCalibratedAt: x.last_calibrated_at as number,
    };
  }

  upsertQuota(q: QuotaEntry): void {
    this.db.prepare(`
      INSERT INTO quota (provider_id, remaining_tokens, granted_tokens, refresh_cadence,
        daily_refresh_time, expires_at, safety_margin_tokens, source, last_calibrated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(provider_id) DO UPDATE SET
        remaining_tokens = excluded.remaining_tokens,
        granted_tokens = excluded.granted_tokens,
        refresh_cadence = excluded.refresh_cadence,
        daily_refresh_time = excluded.daily_refresh_time,
        expires_at = excluded.expires_at,
        safety_margin_tokens = excluded.safety_margin_tokens,
        source = excluded.source,
        last_calibrated_at = excluded.last_calibrated_at
    `).run(
      q.providerId, q.remainingTokens, q.grantedTokens, q.refreshCadence,
      q.dailyRefreshTime, q.expiresAt, q.safetyMarginTokens, q.source, q.lastCalibratedAt,
    );
  }

  decrementQuota(providerId: string, tokens: number): void {
    // remaining_tokens IS NULL 表示不限额（无口径/永久免费），不参与扣减——否则会被 COALESCE 当 0 扣成 0 而误判耗尽
    this.db.prepare(
      'UPDATE quota SET remaining_tokens = MAX(0, remaining_tokens - ?) WHERE provider_id = ? AND remaining_tokens IS NOT NULL',
    ).run(tokens, providerId);
  }

  // ---------- health ----------
  getHealth(providerId: string): HealthRecord | null {
    const r = this.db.prepare('SELECT * FROM health WHERE provider_id = ?').get(providerId);
    if (!r) return null;
    const x = r as Record<string, unknown>;
    return {
      providerId: x.provider_id as string,
      ewmaTtftMs: (x.ewma_ttft_ms as number | null) ?? null,
      successCount24h: x.success_count_24h as number,
      failCount24h: x.fail_count_24h as number,
      probationRemaining: x.probation_remaining as number,
      updatedAt: x.updated_at as number,
    };
  }

  upsertHealth(h: HealthRecord): void {
    this.db.prepare(`
      INSERT INTO health (provider_id, ewma_ttft_ms, success_count_24h, fail_count_24h, probation_remaining, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(provider_id) DO UPDATE SET
        ewma_ttft_ms = excluded.ewma_ttft_ms,
        success_count_24h = excluded.success_count_24h,
        fail_count_24h = excluded.fail_count_24h,
        probation_remaining = excluded.probation_remaining,
        updated_at = excluded.updated_at
    `).run(h.providerId, h.ewmaTtftMs, h.successCount24h, h.failCount24h, h.probationRemaining, h.updatedAt);
  }

  // ---------- events ----------
  insertEvent(e: RouterEvent): number {
    const r = this.db.prepare(`
      INSERT INTO events (ts, kind, provider_id, from_provider, to_provider, reason_code, switch_ms, detail)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(e.ts, e.kind, e.providerId, e.fromProvider, e.toProvider, e.reasonCode, e.switchMs, e.detail);
    return Number(r.lastInsertRowid);
  }

  listEvents(limit = 100): RouterEvent[] {
    return this.db.prepare('SELECT * FROM events ORDER BY ts DESC LIMIT ?').all(limit)
      .map((r) => {
        const x = r as Record<string, unknown>;
        return {
          id: x.id as number,
          ts: x.ts as number,
          kind: x.kind as RouterEvent['kind'],
          providerId: (x.provider_id as string | null) ?? null,
          fromProvider: (x.from_provider as string | null) ?? null,
          toProvider: (x.to_provider as string | null) ?? null,
          reasonCode: (x.reason_code as RouterEvent['reasonCode']) ?? null,
          switchMs: (x.switch_ms as number | null) ?? null,
          detail: x.detail as string,
        };
      });
  }

  countBlockedEvents(): number {
    const r = this.db.prepare("SELECT COUNT(*) AS c FROM events WHERE kind = 'block'").get() as { c: number };
    return r.c;
  }

  // ---------- usage ----------
  insertUsage(u: { providerId: string; alias: string; modelCode: string; promptTokens: number; completionTokens: number; ok: boolean }): void {
    this.db.prepare(`
      INSERT INTO usage (ts, provider_id, alias, model_code, prompt_tokens, completion_tokens, ok)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(Date.now(), u.providerId, u.alias, u.modelCode, u.promptTokens, u.completionTokens, u.ok ? 1 : 0);
  }

  close(): void {
    this.db.close();
  }
}
