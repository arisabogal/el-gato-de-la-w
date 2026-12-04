CREATE TABLE IF NOT EXISTS channel (
 id text PRIMARY KEY, name text NOT NULL, mode text NOT NULL DEFAULT 'simulation',
 version int NOT NULL DEFAULT 1, stopped boolean NOT NULL DEFAULT false, settings jsonb NOT NULL DEFAULT '{}',
 session text NOT NULL, started bigint NOT NULL, served bigint NOT NULL DEFAULT 0, health text NOT NULL DEFAULT 'offline',
 broadcaster bigint UNIQUE, subscription text, vault text, last_event bigint, latency int NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS policy (channel text REFERENCES channel ON DELETE CASCADE, id text, body jsonb NOT NULL, PRIMARY KEY(channel,id));
CREATE TABLE IF NOT EXISTS job (
 channel text REFERENCES channel ON DELETE CASCADE, id text, event text NOT NULL, source text NOT NULL, session text NOT NULL,
 content text, author text, subject text, reply text, exempt boolean NOT NULL, created bigint NOT NULL,
 received bigint NOT NULL, deadline bigint NOT NULL, version int NOT NULL, state text NOT NULL DEFAULT 'queued',
 available bigint NOT NULL, lease text, attempts int NOT NULL DEFAULT 0, PRIMARY KEY(channel,id), UNIQUE(channel,event)
);
CREATE INDEX IF NOT EXISTS job_queue ON job(channel,available,received) WHERE state IN ('queued','leased');
CREATE INDEX IF NOT EXISTS job_private ON job(channel,subject);
CREATE TABLE IF NOT EXISTS decision (
 channel text NOT NULL, id text NOT NULL, session text NOT NULL, source text NOT NULL, rule text,
 matched jsonb NOT NULL, confidence float8 NOT NULL, action text NOT NULL, status text NOT NULL, version int NOT NULL,
 model text NOT NULL, latency int NOT NULL, elapsed int NOT NULL, created bigint NOT NULL,
 feedback text, minutes int, cost float8 NOT NULL DEFAULT 0, batch text, approved boolean DEFAULT false,
 dispatched bigint, retry_at bigint DEFAULT 0, attempts int DEFAULT 0, reason text,
 PRIMARY KEY(channel,id), FOREIGN KEY(channel,id) REFERENCES job(channel,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS decision_feed ON decision(channel,session,created DESC);
CREATE INDEX IF NOT EXISTS decision_outbox ON decision(status,retry_at) WHERE status IN ('pending','sending','reversing');
CREATE TABLE IF NOT EXISTS usage (id text PRIMARY KEY, channel text REFERENCES channel ON DELETE CASCADE, session text NOT NULL,
 ts bigint NOT NULL, model text NOT NULL, count int NOT NULL, tokens int NOT NULL, cost float8 NOT NULL, ms int NOT NULL, outcome text NOT NULL);
CREATE INDEX IF NOT EXISTS usage_rollup ON usage(channel,ts);
CREATE TABLE IF NOT EXISTS reservation (id text PRIMARY KEY, kind text NOT NULL, channel text NOT NULL, ts bigint NOT NULL, until_ms bigint NOT NULL,
 tokens int NOT NULL, active boolean NOT NULL DEFAULT true, cost float8 NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS reservation_window ON reservation(kind,ts);
CREATE TABLE IF NOT EXISTS scheduler (id text PRIMARY KEY, cooldown bigint NOT NULL DEFAULT 0);
INSERT INTO scheduler(id) VALUES ('jev'),('kick'),('queue') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS optout(channel text REFERENCES channel ON DELETE CASCADE, subject text, PRIMARY KEY(channel,subject));
CREATE TABLE IF NOT EXISTS login_session(hash text PRIMARY KEY, actor text NOT NULL, memberships jsonb NOT NULL, expiry bigint NOT NULL);
ALTER TABLE login_session ADD COLUMN IF NOT EXISTS workos_subject text;
ALTER TABLE login_session ADD COLUMN IF NOT EXISTS workos_email text;
ALTER TABLE login_session ADD COLUMN IF NOT EXISTS workos_sid text;
CREATE TABLE IF NOT EXISTS workos_login (
 state_hash text PRIMARY KEY, browser_hash text NOT NULL, verifier text NOT NULL,
 return_path text NOT NULL, expiry bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS workos_login_expiry ON workos_login(expiry);
CREATE TABLE IF NOT EXISTS channel_moderator (
 channel text NOT NULL REFERENCES channel ON DELETE CASCADE,
 email text NOT NULL,
 workos_subject text,
 authorized_at bigint NOT NULL,
 PRIMARY KEY(channel,email)
);
CREATE INDEX IF NOT EXISTS channel_moderator_identity ON channel_moderator(email,workos_subject);
CREATE TABLE IF NOT EXISTS oauth(state text PRIMARY KEY, session_hash text NOT NULL, channel text NOT NULL, verifier text NOT NULL, scopes text NOT NULL, expiry bigint NOT NULL);
ALTER TABLE channel ADD COLUMN IF NOT EXISTS kick_connection_version int NOT NULL DEFAULT 0;
ALTER TABLE oauth ADD COLUMN IF NOT EXISTS kick_connection_version int NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS heartbeat(id text PRIMARY KEY, ts bigint NOT NULL);


CREATE TABLE IF NOT EXISTS inbox_gate(channel text PRIMARY KEY REFERENCES channel ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS action_gate(channel text PRIMARY KEY REFERENCES channel ON DELETE CASCADE);
INSERT INTO inbox_gate SELECT id FROM channel ON CONFLICT DO NOTHING;
INSERT INTO action_gate SELECT id FROM channel ON CONFLICT DO NOTHING;

ALTER TABLE usage ADD COLUMN IF NOT EXISTS uncertain_cost float8 NOT NULL DEFAULT 0;
ALTER TABLE channel ADD COLUMN IF NOT EXISTS grant_checked bigint NOT NULL DEFAULT 0;
ALTER TABLE channel ADD COLUMN IF NOT EXISTS stream_subscription text;
ALTER TABLE channel ADD COLUMN IF NOT EXISTS stream_started bigint;
ALTER TABLE channel ADD COLUMN IF NOT EXISTS stream_checked bigint;
ALTER TABLE channel ADD COLUMN IF NOT EXISTS stream_event_at bigint NOT NULL DEFAULT 0;
ALTER TABLE job ADD COLUMN IF NOT EXISTS badges jsonb;

CREATE TABLE IF NOT EXISTS operator_event(channel text NOT NULL,id text NOT NULL,actor text NOT NULL,operation text NOT NULL,at_ms bigint NOT NULL,
 FOREIGN KEY(channel,id) REFERENCES job(channel,id) ON DELETE CASCADE);

CREATE TABLE IF NOT EXISTS policy_history(channel text REFERENCES channel ON DELETE CASCADE,version int,rules jsonb NOT NULL,PRIMARY KEY(channel,version));

ALTER TABLE channel ADD COLUMN IF NOT EXISTS receipt_until bigint NOT NULL DEFAULT 0;
ALTER TABLE channel ADD COLUMN IF NOT EXISTS receipt_owns_subscription boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS kick_receipt (
 channel text REFERENCES channel ON DELETE CASCADE,
 message_id text NOT NULL,
 event_id text NOT NULL,
 content text NOT NULL,
 received bigint NOT NULL,
 PRIMARY KEY(channel,message_id),
 UNIQUE(channel,event_id)
);
ALTER TABLE kick_receipt ADD COLUMN IF NOT EXISTS badges jsonb;
