/**
 * Schema migrations. Forward only, applied in order, each in its own transaction.
 *
 * Identifying data never sits in a column in the clear: documents and personal
 * details are stored as encrypted payloads and the tables hold opaque ids
 * (spec 9).
 */
export type Migration = { version: number; name: string; sql: string };

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "initial",
    sql: `
      PRAGMA foreign_keys = ON;

      CREATE TABLE cases (
        id                TEXT PRIMARY KEY,
        tax_year          INTEGER NOT NULL,
        rule_version      TEXT NOT NULL,
        mapping_version   TEXT NOT NULL,
        revision          INTEGER NOT NULL DEFAULT 0,
        report_scope      TEXT NOT NULL CHECK (report_scope IN ('joint','selfOnly','unknown')),
        computation_type  TEXT NOT NULL CHECK (computation_type IN ('separate','joint','undecided')),
        screening         TEXT NOT NULL CHECK (screening IN ('pending','blocked','eligible')),
        created_at        TEXT NOT NULL,
        updated_at        TEXT NOT NULL
      ) STRICT;

      CREATE TABLE persons (
        id          TEXT PRIMARY KEY,
        case_id     TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
        role        TEXT NOT NULL CHECK (role IN ('registered','partner')),
        birth_year  INTEGER,
        birth_month INTEGER,
        sex         TEXT CHECK (sex IN ('male','female')),
        residency   TEXT NOT NULL CHECK (residency IN ('resident','nonResident','unknown')),
        -- name and id number live only inside the encrypted payload
        payload     BLOB,
        UNIQUE (case_id, role)
      ) STRICT;

      CREATE TABLE children (
        id                     TEXT PRIMARY KEY,
        case_id                TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
        birth_year             INTEGER NOT NULL,
        birth_month            INTEGER,
        custody                TEXT NOT NULL CHECK (custody IN ('column1','column2')),
        attributed_to          TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
        has_disability         INTEGER NOT NULL CHECK (has_disability IN (0,1)),
        single_parent_no_second INTEGER NOT NULL CHECK (single_parent_no_second IN (0,1)),
        deferred_point         INTEGER NOT NULL CHECK (deferred_point IN (0,1)),
        payload                BLOB
      ) STRICT;

      CREATE TABLE documents (
        id              TEXT PRIMARY KEY,
        case_id         TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
        person_id       TEXT REFERENCES persons(id) ON DELETE SET NULL,
        tax_year        INTEGER,
        kind            TEXT NOT NULL,
        state           TEXT NOT NULL,
        digest          TEXT NOT NULL,
        issuer_id       TEXT,
        replaces_id     TEXT REFERENCES documents(id) ON DELETE SET NULL,
        stored_blob_ref TEXT NOT NULL,
        created_at      TEXT NOT NULL,
        UNIQUE (case_id, digest)
      ) STRICT;

      CREATE INDEX documents_by_person_year ON documents (case_id, person_id, tax_year);
      CREATE INDEX documents_by_issuer ON documents (case_id, issuer_id, tax_year);

      CREATE TABLE candidates (
        id           TEXT PRIMARY KEY,
        case_id      TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
        person_id    TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
        field_key    TEXT NOT NULL,
        role         TEXT NOT NULL CHECK (role IN ('registered','partner','household')),
        amount       TEXT NOT NULL,
        state        TEXT NOT NULL CHECK (state IN ('proposed','approved','rejected')),
        origin       TEXT NOT NULL CHECK (origin IN ('codeAnchored','template','ocr','manual')),
        confidence   TEXT NOT NULL CHECK (confidence IN ('matched','ambiguous','manual')),
        document_id  TEXT REFERENCES documents(id) ON DELETE CASCADE,
        page         INTEGER,
        bbox         TEXT,
        label        TEXT,
        raw          TEXT,
        source_code  TEXT,
        year_column  TEXT CHECK (year_column IN ('current','prior','unknown')),
        created_at   TEXT NOT NULL
      ) STRICT;

      CREATE INDEX candidates_by_field ON candidates (case_id, field_key, state);
      CREATE INDEX candidates_by_document ON candidates (document_id);

      CREATE TABLE answers (
        case_id    TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
        question   TEXT NOT NULL,
        person_id  TEXT REFERENCES persons(id) ON DELETE CASCADE,
        tax_year   INTEGER,
        value      TEXT NOT NULL,
        answered_at TEXT NOT NULL,
        PRIMARY KEY (case_id, question, person_id, tax_year)
      ) STRICT;

      CREATE TABLE residence_periods (
        id          TEXT PRIMARY KEY,
        case_id     TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
        person_id   TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
        locality_id TEXT NOT NULL,
        from_date   TEXT NOT NULL,
        to_date     TEXT,
        evidence    TEXT NOT NULL
      ) STRICT;

      CREATE TABLE audit_events (
        seq            INTEGER PRIMARY KEY AUTOINCREMENT,
        case_id        TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
        revision       INTEGER NOT NULL,
        timestamp      TEXT NOT NULL,
        actor          TEXT NOT NULL CHECK (actor IN ('localUser','system')),
        action         TEXT NOT NULL,
        entity_id      TEXT NOT NULL,
        previous_state TEXT,
        next_state     TEXT
      ) STRICT;

      CREATE INDEX audit_by_case ON audit_events (case_id, seq);
    `,
  },
];

export const LATEST_VERSION = MIGRATIONS[MIGRATIONS.length - 1]!.version;
