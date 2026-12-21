function notFound(req, res) {
  res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.originalUrl}` });
}

function errorHandler(err, req, res, _next) {
  let status = err.status || 500;
  let message = err.message || 'Something went wrong on the server';

  // MongoDB duplicate key error
  if (err.code === 11000 || err.code === 'ER_DUP_ENTRY') {
    status = 409;
    message = 'An account or record with these details already exists';
  } else if (err.name === 'ValidationError') {
    status = 400;
    message = Object.values(err.errors || {}).map((e) => e.message).join(', ') || 'Validation failed';
  } else if (err.name === 'CastError') {
    status = 400;
    message = `Invalid format for field: ${err.path}`;
  }

  if (status === 500) {
    console.error('Server error:', err);
    if (process.env.NODE_ENV === 'production') {
      message = 'Internal server error';
    }
  }

  const extra = err.extra || (err.newQuote ? { newQuote: err.newQuote } : {});
  res.status(status).json({ success: false, message, ...extra });
}

module.exports = { notFound, errorHandler };
