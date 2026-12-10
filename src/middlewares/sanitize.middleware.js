/**
 * Express 5 compatible MongoDB NoSQL injection sanitizer.
 * Strips keys starting with '$' or containing '.' from req.body, req.params,
 * and mutates req.query in-place without reassigning req.query (which is read-only in Express 5).
 */
const sanitizeObjectInPlace = (target) => {
  if (!target || typeof target !== 'object') return target;

  if (Array.isArray(target)) {
    for (let i = 0; i < target.length; i += 1) {
      sanitizeObjectInPlace(target[i]);
    }
    return target;
  }

  for (const key of Object.keys(target)) {
    if (key.startsWith('$') || key.includes('.')) {
      delete target[key];
      continue;
    }
    sanitizeObjectInPlace(target[key]);
  }
  return target;
};

const sanitizeInputs = (req, res, next) => {
  if (req.body && typeof req.body === 'object') {
    sanitizeObjectInPlace(req.body);
  }
  if (req.params && typeof req.params === 'object') {
    sanitizeObjectInPlace(req.params);
  }
  if (req.query && typeof req.query === 'object') {
    sanitizeObjectInPlace(req.query);
  }
  next();
};

module.exports = sanitizeInputs;
