// Usage: npm run create-admin -- admin@example.com "StrongPass123" "Admin Name"
require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('../db');

(async () => {
  const [email, password, name = 'Administrator'] = process.argv.slice(2);
  if (!email || !password || password.length < 8) {
    console.log('Usage: npm run create-admin -- <email> <password (8+ chars)> [name]');
    process.exit(1);
  }
  const hash = await bcrypt.hash(password, 12);
  await pool.execute(
    "INSERT INTO users (name,email,phone,password_hash,role) VALUES (?,?,?,?, 'admin') " +
    "ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), role = 'admin'",
    [name, email.toLowerCase(), '09000000000', hash]
  );
  console.log('Admin ready:', email);
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
