-- SaaS analytics schema for the text-to-SQL prompting eval.
-- Five tables: plans, users, subscriptions, invoices, events.
-- Foreign keys are declared; node:sqlite does not enforce them by default,
-- but they document intent and keep the gold SQL honest.

PRAGMA foreign_keys = ON;

CREATE TABLE plans (
  id          INTEGER PRIMARY KEY,
  name        TEXT    NOT NULL,
  price_cents INTEGER NOT NULL,
  interval    TEXT    NOT NULL CHECK (interval IN ('month', 'year'))
);

CREATE TABLE users (
  id         INTEGER PRIMARY KEY,
  email      TEXT    NOT NULL UNIQUE,
  name       TEXT    NOT NULL,
  country    TEXT    NOT NULL,
  created_at TEXT    NOT NULL  -- ISO-8601 date (YYYY-MM-DD)
);

CREATE TABLE subscriptions (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  plan_id     INTEGER NOT NULL REFERENCES plans(id),
  status      TEXT    NOT NULL CHECK (status IN ('active', 'canceled', 'trialing')),
  started_at  TEXT    NOT NULL,        -- ISO-8601 date
  canceled_at TEXT                     -- ISO-8601 date, NULL when not canceled
);

CREATE TABLE invoices (
  id           INTEGER PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id),
  amount_cents INTEGER NOT NULL,
  status       TEXT    NOT NULL CHECK (status IN ('paid', 'open', 'void')),
  issued_at    TEXT    NOT NULL,       -- ISO-8601 date
  paid_at      TEXT                    -- ISO-8601 date, NULL when not paid
);

CREATE TABLE events (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  type       TEXT    NOT NULL,         -- e.g. 'login', 'export', 'invite', 'upgrade'
  created_at TEXT    NOT NULL          -- ISO-8601 date
);

CREATE INDEX idx_subscriptions_user ON subscriptions(user_id);
CREATE INDEX idx_subscriptions_plan ON subscriptions(plan_id);
CREATE INDEX idx_invoices_user      ON invoices(user_id);
CREATE INDEX idx_events_user        ON events(user_id);
