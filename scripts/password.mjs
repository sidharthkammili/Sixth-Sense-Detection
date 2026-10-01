export async function readPassword() {
  if (process.env.SSD_NEW_CLIENT_PASSWORD) return process.env.SSD_NEW_CLIENT_PASSWORD;
  if (!process.stdin.isTTY) throw new Error('Use an interactive terminal, or supply SSD_NEW_CLIENT_PASSWORD for automation.');
  process.stdout.write('Password (at least 12 characters): ');
  process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding('utf8');
  return new Promise((resolve, reject) => {
    let password = '';
    const done = error => {
      process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off('data', onData); process.stdout.write('\n');
      if (error) reject(error); else resolve(password);
    };
    const onData = data => {
      for (const c of data) {
        if (c === '\u0003') return done(new Error('Cancelled.'));
        if (c === '\r' || c === '\n') return done();
        if (c === '\u007f' || c === '\b') password = password.slice(0, -1);
        else if (c >= ' ') password += c;
      }
    };
    process.stdin.on('data', onData);
  });
}
