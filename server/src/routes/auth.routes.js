/** Auth routes - signup / login (JWT + bcryptjs). Role is ALWAYS 'fan'. */
const router = require('express').Router();
const User = require('../models/user.js');
const { z } = require('zod');
const { generateToken } = require('../utils/token.js');
const { authenticate } = require('../middleware/auth.js');

const signupSchema = z.object({
  name: z.string().min(2).max(50),
  email: z.string().email().transform((v) => v.toLowerCase()),
  password: z.string().min(6),
});
const loginSchema = z.object({
  email: z.string().email().transform((v) => v.toLowerCase()),
  password: z.string().min(6),
});

const authLimiter = require('express-rate-limit')({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { success: false, error: 'Too many auth attempts, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const publicUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  role: user.role,
  createdAt: user.createdAt,
});

router.get('/profile', authenticate, async (req, res, next) => {
  try {
    const user = await User.findById(req.user.userId).select('name email role createdAt');
    if (!user) return res.status(404).json({ success: false, error: 'Account not found' });
    return res.json({ success: true, user: publicUser(user) });
  } catch (err) { return next(err); }
});

router.patch('/profile', authenticate, async (req, res, next) => {
  try {
    const parsed = z.object({ name: z.string().trim().min(2).max(50) }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'Name must be between 2 and 50 characters' });
    const user = await User.findById(req.user.userId);
    if (!user) return res.status(404).json({ success: false, error: 'Account not found' });
    user.name = parsed.data.name;
    await user.save();
    return res.json({ success: true, user: publicUser(user) });
  } catch (err) { return next(err); }
});

router.post('/signup', authLimiter, async (req, res, next) => {
  try {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false, code: 'VALIDATION_ERROR', error: parsed.error.issues[0].message,
      });
    }
    const { name, email, password } = parsed.data;

    if (await User.exists({ email })) {
      return res.status(409).json({
        success: false, code: 'EMAIL_EXISTS', error: 'An account with this email already exists',
      });
    }

    const user = new User({ name, email, passwordHash: password, role: 'fan' });
    await user.save();

    return res.status(201).json({ success: true, token: generateToken(user), user: publicUser(user) });
  } catch (err) { next(err); }
});

router.post('/login', authLimiter, async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false, code: 'VALIDATION_ERROR', error: parsed.error.issues[0].message,
      });
    }
    const { email, password } = parsed.data;
    const user = await User.findOne({ email }).select('+passwordHash');
    const generic = {
      success: false, code: 'INVALID_CREDENTIALS', error: 'Invalid credentials - email or password incorrect',
    };
    // Always run bcrypt.compare to avoid leaking which field was wrong via timing.
    const dummyHash = '$2a$10$C6UzMDM.H6dfI/f/IKcEe.5R7Z6Zj5pJ0R7YQ1p3F8zYGKqI0JtG6';
    const matches = user
      ? await user.comparePassword(password)
      : await require('bcryptjs').compare(password, dummyHash);

    if (!user || !matches) return res.status(401).json(generic);

    return res.json({ success: true, token: generateToken(user), user: publicUser(user) });
  } catch (err) { next(err); }
});

module.exports = router;
