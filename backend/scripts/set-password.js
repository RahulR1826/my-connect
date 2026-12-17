// Sets a new sign-in password for MY CONNECT staff accounts. You type the password; it is never shown,
// written to a file or passed on the command line.
//
//   node --env-file-if-exists=.env scripts/set-password.js                 every active account
//   node --env-file-if-exists=.env scripts/set-password.js --email a@b.c   one account
//
// It works on the database in MYSQL_URL. To change the live site's accounts, run it with the live site's
// MYSQL_URL. Everyone affected is signed out, so the old password stops working at once.
import readline from 'node:readline';
import { closeDb, databaseName, getDb, openDb } from '../src/db/index.js';
import { hashPassword, passwordProblem } from '../src/auth/passwords.js';

function ask(prompt, { hidden = false } = {}) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let muted = false;
    rl._writeToOutput = s => { if (!muted) rl.output.write(s); };
    rl.question(prompt, answer => { if (hidden) rl.output.write('\n'); rl.close(); resolve(answer); });
    muted = hidden;
  });
}

const args = process.argv.slice(2);
const emailAt = args.indexOf('--email');
const email = emailAt >= 0 ? String(args[emailAt + 1] || '').trim().toLowerCase() : null;
if (emailAt >= 0 && !email) { console.error('Give the account after --email, e.g. --email superadmin@myconnect.demo'); process.exit(1); }

await openDb();
const db = getDb();
try {
  const users = email
    ? (await db.prepare('SELECT id, email FROM users WHERE email = ?').all(email))
    : (await db.prepare('SELECT id, email FROM users WHERE is_active = 1 ORDER BY CAST(extension AS SIGNED)').all());
  if (!users.length) { console.error(email ? `No account with the email ${email}.` : 'There are no active accounts.'); process.exitCode = 1; }
  else {
    const host = new URL(process.env.MYSQL_URL || process.env.DATABASE_URL).hostname;
    console.log(`Database: ${databaseName()} on ${host}`);
    console.log(email ? `Account: ${users[0].email}` : `Accounts: all ${users.length} active staff accounts (${users[0].email} and others)`);
    const password = await ask('New password: ', { hidden: true });
    const problem = passwordProblem(password);
    if (problem) { console.error(problem); process.exitCode = 1; }
    else if ((await ask('Type it again: ', { hidden: true })) !== password) { console.error('The two passwords are different. Nothing was changed.'); process.exitCode = 1; }
    else if ((await ask(`Change the password of ${users.length} account${users.length > 1 ? 's' : ''}? Type yes: `)).trim().toLowerCase() !== 'yes') { console.log('Nothing was changed.'); }
    else {
      for (const u of users) {
        const { salt, hash } = await hashPassword(password);
        (await db.prepare('UPDATE users SET salt = ?, password_hash = ? WHERE id = ?').run(salt, hash, u.id));
        (await db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(u.id));
      }
      console.log(`Done. ${users.length} account${users.length > 1 ? 's' : ''} now use${users.length > 1 ? '' : 's'} the new password, and everyone was signed out.`);
    }
  }
} finally {
  await closeDb();
}
