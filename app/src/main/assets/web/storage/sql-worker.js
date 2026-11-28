const CDN = '/';

importScripts(CDN + 'storage/sqlite3.js');

let db = null;
// Kept at module scope (not just inside _sqlInit) so a later wipe/teardown
// can reach the same pool handle instead of re-deriving it.
let _poolUtil = null;

async function _sqlInit() {
    const wasmResp = await fetch(CDN + 'storage/sqlite3.wasm');
    if (!wasmResp.ok) throw new Error('WASM fetch failed: ' + wasmResp.status + ' ' + wasmResp.url);
    const wasmBinary = new Uint8Array(await wasmResp.arrayBuffer());

    const sqlite3 = await sqlite3InitModule({
        print: () => {}, printErr: () => {},
        wasmBinary
    });

    _poolUtil = await sqlite3.installOpfsSAHPoolVfs({ name: 'askly-pool', clearOnClose: false });
    db = new _poolUtil.OpfsSAHPoolDb('askly.db');
    db.exec(`
        CREATE TABLE IF NOT EXISTS messages (
            id                      TEXT PRIMARY KEY,
            conversation_id         TEXT NOT NULL,
            user_id                 TEXT,
            conversation_partner_id TEXT,
            text                    TEXT,
            created_at              TEXT,
            is_read                 INTEGER DEFAULT 0,
            reactions               TEXT,
            conv_version            INTEGER DEFAULT 0,
            message_type            TEXT DEFAULT 'text',
            image_url               TEXT,
            image_base64            TEXT,
            voice_base64            TEXT,
            metadata                TEXT,
            users_json              TEXT,
            star_recipient_id       TEXT,
            star_recipient_name     TEXT,
            replied_message_id      TEXT,
            replied_message_text    TEXT,
            is_separator            INTEGER DEFAULT 0,
            mentions                TEXT,
            group_color             TEXT,
            voice_transcript        TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_msg_conv_time
            ON messages(conversation_id, created_at);
        CREATE TABLE IF NOT EXISTS conversations (
            id                    TEXT PRIMARY KEY,
            version               INTEGER DEFAULT 0,
            conversation_feed_version INTEGER DEFAULT 0,
            group_feed_version    INTEGER DEFAULT 0,
            unread                INTEGER DEFAULT 0,
            history_fetched_below INTEGER,
            superstar_sent        INTEGER DEFAULT 0,
            draft_text            TEXT,
            draft_updated_at      INTEGER DEFAULT 0,
            reply_draft_id        TEXT,
            reply_draft_text      TEXT
        );
        CREATE TABLE IF NOT EXISTS feed_items (
            conv_id              TEXT PRIMARY KEY,
            sort_time            TEXT NOT NULL DEFAULT '',
            other_user_id        TEXT,
            other_user_name      TEXT,
            other_user_display   TEXT,
            other_user_pic       TEXT,
            question_id          TEXT,
            question_feed_version INTEGER DEFAULT 0,
            question_text        TEXT,
            question_user_id     TEXT,
            question_image_url   TEXT,
            i_am_asker           TEXT DEFAULT 'false',
            title_html           TEXT,
            last_text            TEXT,
            last_from            TEXT,
            last_at              TEXT,
            last_type            TEXT,
            meta_time            TEXT,
            question_created_at  TEXT,
            unread_count         INTEGER DEFAULT 0,
            is_unopened          INTEGER DEFAULT 0,
            updated_at           INTEGER DEFAULT 0,
            is_group             INTEGER DEFAULT 0,
            group_id             TEXT,
            gap_kind             TEXT,
            gap_lo               INTEGER,
            gap_hi               INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_feed_sort
            ON feed_items(sort_time DESC);
        CREATE INDEX IF NOT EXISTS idx_feed_page
            ON feed_items(sort_time DESC, updated_at DESC, conv_id ASC);
        CREATE TABLE IF NOT EXISTS feed_versions (
            key   TEXT PRIMARY KEY,
            value INTEGER DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS friends_bar (
            friendship_id   TEXT PRIMARY KEY,
            conversation_id TEXT,
            unread_count    INTEGER DEFAULT 0,
            user_id         TEXT,
            user_name       TEXT,
            user_display    TEXT,
            user_pic        TEXT,
            sort_order      INTEGER DEFAULT 0,
            friends_version INTEGER DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS user_pics (
            user_id      TEXT PRIMARY KEY,
            url          TEXT,
            image_base64 TEXT,
            cached_at    INTEGER DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS question_images (
            question_id  TEXT PRIMARY KEY,
            image_url    TEXT,
            image_base64 TEXT,
            cached_at    INTEGER DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS profiles (
            user_id                  TEXT PRIMARY KEY,
            version                  INTEGER DEFAULT 0,
            name                     TEXT,
            display_name             TEXT,
            bio                      TEXT,
            age                      INTEGER,
            gender                   TEXT,
            country                  TEXT,
            likes                    INTEGER DEFAULT 0,
            hide_age                 INTEGER DEFAULT 0,
            hide_gender              INTEGER DEFAULT 0,
            hide_country             INTEGER DEFAULT 0,
            profile_photos           TEXT,
            profile_picture_url      TEXT,
            profile_picture_base64   TEXT,
            rejected_questions_count INTEGER DEFAULT 0,
            banned_until             TEXT,
            birthdate                TEXT,
            friends_version          INTEGER DEFAULT 0,
            group_id                 INTEGER,
            active_groups            TEXT,
            streak_count             INTEGER DEFAULT 0,
            streak_last_date         TEXT,
            timezone                 TEXT,
            customized               TEXT,
            coins                    INTEGER DEFAULT 0,
            cached_at                INTEGER DEFAULT 0
        );
    `);
}

self.onmessage = async function(e) {
    const { id, type, sql, bind } = e.data;
    try {
        if (type === 'wipe') {
            // Full hard reset of the SQLite storage. Must run in this worker:
            // the OPFS SAH pool holds its file handles open/locked here, so a
            // main-thread removeEntry() on these files fails silently.
            try { if (db) db.close(); } catch (_) {}
            db = null;
            if (_poolUtil) {
                try {
                    // Removes every backing file the pool owns and clears its
                    // internal capacity/registry — a true hard reset, not just
                    // a delete of the 'askly.db' entry.
                    await _poolUtil.wipeFiles();
                } catch (_) {}
                try {
                    // Releases the pool's VFS registration and OPFS handles
                    // entirely so a fresh _sqlInit() rebuilds from nothing.
                    await _poolUtil.removeVfs();
                } catch (_) {}
            }
            _poolUtil = null;
            self.postMessage({ id, ok: true });
            return;
        }
        if (type === 'init') {
            await _sqlInit();
            // Migration: add columns missing from older message schema
            for (const colDef of [
                'star_recipient_id TEXT',
                'star_recipient_name TEXT',
                'image_base64 TEXT',
                'voice_base64 TEXT',
                'replied_message_id TEXT',
                'replied_message_text TEXT',
                'is_separator INTEGER DEFAULT 0',
                'mentions TEXT',  // group @mentions: JSON [{id, name}]
                'group_color TEXT', // group chats: the sender's pride color for their bubble
                'voice_transcript TEXT' // voice notes: transcript text from the server
            ]) {
                try { db.exec('ALTER TABLE messages ADD COLUMN ' + colDef); } catch (_) {}
            }
            // Migration: add any feed_items columns missing from older schema runs.
            for (const colDef of [
                "sort_time            TEXT NOT NULL DEFAULT ''",
                "other_user_id        TEXT",
                "other_user_name      TEXT",
                "other_user_display   TEXT",
                "other_user_pic       TEXT",
                "question_id          TEXT",
                "question_feed_version INTEGER DEFAULT 0",
                "question_text        TEXT",
                "question_user_id     TEXT",
                "question_image_url   TEXT",
                "i_am_asker           TEXT DEFAULT 'false'",
                "title_html           TEXT",
                "last_text            TEXT",
                "last_from            TEXT",
                "last_at              TEXT",
                "last_type            TEXT",
                "meta_time            TEXT",
                "question_created_at  TEXT",
                "unread_count         INTEGER DEFAULT 0",
                "is_unopened          INTEGER DEFAULT 0",
                "updated_at           INTEGER DEFAULT 0",
                "is_group             INTEGER DEFAULT 0",
                "group_id             TEXT",
                "gap_kind             TEXT",
                "gap_lo               INTEGER",
                "gap_hi               INTEGER"
            ]) {
                try { db.exec('ALTER TABLE feed_items ADD COLUMN ' + colDef); } catch (_) {}
            }
            // Migration: keep the feed cursor for each entity instead of
            // guessing with a global +1 counter.
            try { db.exec('ALTER TABLE conversations ADD COLUMN conversation_feed_version INTEGER DEFAULT 0'); } catch (_) {}
            // Migration: groups keep their OWN feed cursor (group_feed_version),
            // separate from conversation_feed_version. When the column is first
            // added, wipe any group versions that older builds wrote into the
            // 1:1 cursor, or MAX(conversation_feed_version) would stay inflated.
            try {
                db.exec('ALTER TABLE conversations ADD COLUMN group_feed_version INTEGER DEFAULT 0');
                try {
                    db.exec(`UPDATE conversations SET conversation_feed_version = 0
                             WHERE id IN (SELECT conv_id FROM feed_items WHERE other_user_id LIKE 'group-%')`);
                } catch (_) {}
            } catch (_) {}
            // Migration: index on sort_time for fast ordered reads
            try { db.exec('CREATE INDEX IF NOT EXISTS idx_feed_sort ON feed_items(sort_time DESC)'); } catch (_) {}
            // Migration: composite index matching the paged feed query's ORDER BY
            try { db.exec('CREATE INDEX IF NOT EXISTS idx_feed_page ON feed_items(sort_time DESC, updated_at DESC, conv_id ASC)'); } catch (_) {}
            // Migration: ensure feed_versions table exists
            try {
                db.exec(`CREATE TABLE IF NOT EXISTS feed_versions (
                    key   TEXT PRIMARY KEY,
                    value INTEGER DEFAULT 0
                )`);
            } catch (_) {}
            // Migration: ensure friends_bar table exists for users upgrading from OPFS JSON
            try {
                db.exec(`CREATE TABLE IF NOT EXISTS friends_bar (
                    friendship_id   TEXT PRIMARY KEY,
                    conversation_id TEXT,
                    unread_count    INTEGER DEFAULT 0,
                    user_id         TEXT,
                    user_name       TEXT,
                    user_display    TEXT,
                    user_pic        TEXT,
                    sort_order      INTEGER DEFAULT 0,
                    friends_version INTEGER DEFAULT 0
                )`);
            } catch (_) {}
            // Migration: add friends_version column for users upgrading from older friends_bar schema
            try { db.exec('ALTER TABLE friends_bar ADD COLUMN friends_version INTEGER DEFAULT 0'); } catch (_) {}
            // Migration: ensure user_pics table exists for users upgrading from older builds
            try {
                db.exec(`CREATE TABLE IF NOT EXISTS user_pics (
                    user_id      TEXT PRIMARY KEY,
                    url          TEXT,
                    image_base64 TEXT,
                    cached_at    INTEGER DEFAULT 0
                )`);
            } catch (_) {}
            // Migration: ensure question_images table exists for users upgrading from older builds
            try {
                db.exec(`CREATE TABLE IF NOT EXISTS question_images (
                    question_id  TEXT PRIMARY KEY,
                    image_url    TEXT,
                    image_base64 TEXT,
                    cached_at    INTEGER DEFAULT 0
                )`);
            } catch (_) {}
            // Migration: ensure profiles table exists for users upgrading from older builds
            try {
                db.exec(`CREATE TABLE IF NOT EXISTS profiles (
                    user_id                  TEXT PRIMARY KEY,
                    version                  INTEGER DEFAULT 0,
                    name                     TEXT,
                    display_name             TEXT,
                    bio                      TEXT,
                    age                      INTEGER,
                    gender                   TEXT,
                    country                  TEXT,
                    likes                    INTEGER DEFAULT 0,
                    hide_age                 INTEGER DEFAULT 0,
                    hide_gender              INTEGER DEFAULT 0,
                    hide_country             INTEGER DEFAULT 0,
                    profile_photos           TEXT,
                    profile_picture_url      TEXT,
                    profile_picture_base64   TEXT,
                    rejected_questions_count INTEGER DEFAULT 0,
                    banned_until             TEXT,
                    birthdate                TEXT,
                    friends_version          INTEGER DEFAULT 0,
                    group_id                 INTEGER,
                    active_groups            TEXT,
                    streak_count             INTEGER DEFAULT 0,
                    streak_last_date         TEXT,
                    timezone                 TEXT,
                    customized               TEXT,
                    coins                    INTEGER DEFAULT 0,
                    cached_at                INTEGER DEFAULT 0
                )`);
            } catch (_) {}
            // Migration: add profile_picture_url to profiles table for users
            // whose local DB already created it without this column (fixes
            // "table profiles has no column named profile_picture_url").
            try { db.exec('ALTER TABLE profiles ADD COLUMN profile_picture_url TEXT'); } catch (_) {}
            // Migration: add coins to profiles table for users whose local DB
            // was created before coin support existed (fixes coins never saving).
            try { db.exec('ALTER TABLE profiles ADD COLUMN coins INTEGER DEFAULT 0'); } catch (_) {}
            // Migration: add draft_text/draft_updated_at to conversations table
            // for users upgrading from a build without per-chat message drafts.
            try { db.exec('ALTER TABLE conversations ADD COLUMN draft_text TEXT'); } catch (_) {}
            try { db.exec('ALTER TABLE conversations ADD COLUMN draft_updated_at INTEGER DEFAULT 0'); } catch (_) {}
            // Migration: add reply_draft_id/reply_draft_text to conversations
            // table for users upgrading from a build without saved
            // swipe-to-reply drafts.
            try { db.exec('ALTER TABLE conversations ADD COLUMN reply_draft_id TEXT'); } catch (_) {}
            try { db.exec('ALTER TABLE conversations ADD COLUMN reply_draft_text TEXT'); } catch (_) {}
            self.postMessage({ id, ok: true }); return;
        }
        if (!db) throw new Error('DB not initialised');
        if (type === 'run') {
            db.exec({ sql, bind: bind || [] });
            self.postMessage({ id, ok: true });
        } else if (type === 'all') {
            const rows = [];
            db.exec({ sql, bind: bind || [], rowMode: 'object', resultRows: rows });
            self.postMessage({ id, ok: true, rows });
        } else if (type === 'get') {
            const rows = [];
            db.exec({ sql, bind: bind || [], rowMode: 'object', resultRows: rows });
            self.postMessage({ id, ok: true, row: rows[0] || null });
        }
    } catch (err) {
        self.postMessage({ id, ok: false, error: err.message });
    }
};
