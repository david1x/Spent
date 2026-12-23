-- Security keys (FIDO2 / WebAuthn, such as a YubiKey) that an account can sign
-- in with after its password. Only the public half of each key is stored.
CREATE TABLE security_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  -- NULL is the owner; otherwise the viewer it belongs to.
  viewer_id INTEGER REFERENCES viewers(id) ON DELETE CASCADE,
  -- base64url, as the browser sends it.
  credential_id TEXT NOT NULL UNIQUE,
  -- JWK, and the COSE number of its algorithm.
  public_key TEXT NOT NULL,
  algorithm INTEGER NOT NULL,
  sign_count INTEGER NOT NULL DEFAULT 0,
  -- JSON array ("usb", "nfc"), a hint for the browser's prompt.
  transports TEXT NOT NULL DEFAULT '[]',
  -- The host the key was added on. Browsers only use a key on that same host.
  rp_id TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at TEXT
);

CREATE INDEX idx_security_keys_viewer ON security_keys(viewer_id);
