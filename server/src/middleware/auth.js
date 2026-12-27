/** JWT auth + role middleware. */
const jwt = require('jsonwebtoken');

const unauthorized = (res, message) =>
  res.status(401).json({ success: false, code: 'NO_TOKEN', error: message });

const authenticate = (req, res, next) => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return unauthorized(res, 'Authentication required');
  }
  const token = header.slice(7);
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    // Normalize: routes can rely on req.user._id / req.user.userId / req.user.role.
    req.user = {
      _id: decoded.userId || decoded._id,
      userId: decoded.userId || decoded._id,
      role: decoded.role || 'fan',
    };
    next();
  } catch (err) {
    const code = err.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN';
    return res.status(401).json({ success: false, code, error: 'Invalid or expired token' });
  }
};

const requireRole = (allowedRoles) => (req, res, next) => {
  if (!req.user) return unauthorized(res, 'Authentication required');
  if (!allowedRoles.includes(req.user.role)) {
    return res.status(403).json({ success: false, code: 'FORBIDDEN', error: 'Insufficient permissions' });
  }
  next();
};

const adminOnly = (req, res, next) => {
  if (!req.user) return unauthorized(res, 'Authentication required');
  requireRole(['admin'])(req, res, next);
};

module.exports = { authenticate, requireRole, adminOnly };
