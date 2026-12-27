/** JWT helpers. The token carries userId AND role so role checks never need a DB hit. */
const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET;
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '1h';

/** Accept a bare id (legacy) or a user document. */
exports.generateToken = (userOrId) => {
  const id = userOrId && typeof userOrId === 'object' ? userOrId._id : userOrId;
  const role = userOrId && typeof userOrId === 'object' ? userOrId.role : 'fan';
  return jwt.sign({ userId: String(id), role }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
};

exports.verifyToken = (token) => jwt.verify(token, JWT_SECRET);

exports.extractTokenFromHeader = (req) => {
  const authHeader = req.headers.authorization;
  return authHeader && authHeader.startsWith('Bearer ')
    ? authHeader.slice(7)
    : undefined;
};
