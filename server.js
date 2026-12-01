// Local / Render entry point. On Netlify the app runs through netlify/functions/api.js instead.
const express = require('express');
const path = require('path');
const app = require('./app');

const PORT = process.env.PORT || 3000;

const server = express();
server.use(app);
server.use(express.static(path.join(__dirname, 'public')));

server.listen(PORT, () => {
  console.log(`\n📚 Smart Library running at http://localhost:${PORT}\n`);
});
