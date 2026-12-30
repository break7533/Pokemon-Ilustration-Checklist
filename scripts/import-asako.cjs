const { refresh } = require('./import-artists.cjs');

if (require.main === module) refresh('asako-ito').catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
