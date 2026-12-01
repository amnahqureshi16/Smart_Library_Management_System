// Netlify Function that serves every /api/* request through the Express app.
const serverless = require('serverless-http');
const app = require('../../app');

const handler = serverless(app);

exports.handler = async (event, context) => {
  // Depending on how Netlify rewrites the URL, the path is either
  // "/api/books" or "/.netlify/functions/api/books". Normalise to "/api/books".
  let path = (event.path || '').replace(/^\/\.netlify\/functions\/api/, '');
  if (!path.startsWith('/api')) path = '/api' + path;
  return handler({ ...event, path }, context);
};
