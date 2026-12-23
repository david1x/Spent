#!/usr/bin/env node
// A new password for the owner's sign-in, for when the old one is forgotten.
// Needs access to the machine or container, which is the point: anyone who
// has that already has the data.
//
//   npm run auth:password
//   docker exec -it spent node scripts/set-password.mjs
//
// It then asks whether to take the second step off too (authenticator app,
// security keys, recovery codes), for when that is what stopped working. The
// sign-in name and the people you share with stay as they are. The owner's
// browsers are signed out.
// The password is asked for, never taken as an argument, so it stays out of
// the shell's history.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

// Both match src/server/auth/index.ts.
const MIN_LENGTH = 10;
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password.normalize("NFKC"), salt, 64, SCRYPT);
  return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64"), hash.toString("base64")].join("$");
}

/** Reads one line, without showing it unless `echo`. */
function ask(question, echo = false) {
  return new Promise((resolve) => {
    const input = process.stdin;
    let text = "";
    process.stdout.write(question);
    input.setRawMode(true);
    input.setEncoding("utf8");
    input.resume();
    const onData = (chunk) => {
      // Arrow keys and the like arrive as one escape sequence.
      if (chunk.startsWith("\u001b")) return;
      for (const char of chunk) {
        if (char === "\r" || char === "\n" || char === "\u0004") {
          input.off("data", onData);
          input.setRawMode(false);
          input.pause();
          process.stdout.write("\n");
          resolve(text);
          return;
        }
        if (char === "\u0003") {
          input.setRawMode(false);
          console.log("\nCancelled. Nothing changed.");
          process.exit(130);
        }
        if (char === "\u007f" || char === "\b") {
          if (echo && text) process.stdout.write("\b \b");
          text = [...text].slice(0, -1).join("");
        } else if (char >= " ") {
          text += char;
          if (echo) process.stdout.write(char);
        }
      }
    };
    input.on("data", onData);
  });
}

const dataDir = process.env.SPENT_DATA_DIR
  ? path.resolve(process.env.SPENT_DATA_DIR)
  : path.join(process.cwd(), "data");
const dbPath = path.join(dataDir, "spent.db");

if (!fs.existsSync(dbPath)) {
  console.error(`No Spent database at ${dbPath}. Set SPENT_DATA_DIR if it lives elsewhere.`);
  process.exit(1);
}
if (!process.stdin.isTTY) {
  console.error("Run this in a terminal, so it can ask for the password. With Docker, add -it: docker exec -it spent node scripts/set-password.mjs");
  process.exit(1);
}

const db = new Database(dbPath);
db.pragma("busy_timeout = 5000");
const setting = (key) => db.prepare("SELECT value FROM settings WHERE key = ?").get(key)?.value ?? null;

if (setting("auth_enabled") !== "1") {
  console.log("Sign-in is off, so there is no password to change. Turn it on in Settings, Security.");
  process.exit(0);
}

console.log(`Setting a new password for "${setting("auth_username")}". What you type isn't shown.`);
const password = await ask("New password: ");
if (password.length < MIN_LENGTH || password.length > 256) {
  console.error(`Use at least ${MIN_LENGTH} characters. Nothing changed.`);
  process.exit(1);
}
if ((await ask("Same password again: ")) !== password) {
  console.error("The two don't match. Nothing changed.");
  process.exit(1);
}

const hasKeys =
  db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'security_keys'").get() != null &&
  db.prepare("SELECT 1 FROM security_keys WHERE viewer_id IS NULL").get() != null;
const dropSecondStep =
  (setting("auth_totp_secret") != null || hasKeys) &&
  /^y(es)?$/i.test((await ask("Also remove the authenticator app and security keys? (y/N) ", true)).trim());

const ended = db.transaction(() => {
  db.prepare("UPDATE settings SET value = ? WHERE key = 'auth_password_hash'").run(hashPassword(password));
  if (dropSecondStep) {
    db.prepare("DELETE FROM settings WHERE key IN ('auth_totp_secret', 'auth_totp_last_step', 'auth_recovery_codes')").run();
    if (hasKeys) db.prepare("DELETE FROM security_keys WHERE viewer_id IS NULL").run();
  }
  return db.prepare("DELETE FROM auth_sessions WHERE viewer_id IS NULL").run().changes;
})();
db.close();
console.log(`The password is changed (${ended} browser(s) signed out). Sign in with the new one.`);
if (dropSecondStep) console.log("The second step is off. Add it again in Settings, Security.");
// A paused input can still hold the process open.
process.exit(0);
