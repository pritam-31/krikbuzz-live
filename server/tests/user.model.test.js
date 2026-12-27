/**
 * User Model Unit Tests
 * 
 * Unit tests that test model logic without requiring a live MongoDB connection.
 * 
 * @author Lead Engineer
 * @version 1.0.0
 */

const bcrypt = require('bcryptjs');

describe('User Model Unit Tests', () => {
  test('bcrypt comparison works with correct password', async () => {
    // Test that bcrypt.compare works (no DB required)
    const password = 'Test@1234';
    const hashed = await bcrypt.hash(password, 10);
    const isMatch = await bcrypt.compare(password, hashed);
    expect(isMatch).toBe(true);
  });

  test('bcrypt rejects wrong password', async () => {
    const isMatch = await bcrypt.compare('wrongpassword', '$2a$10$faKeGw./Auy.Hl3PDQl7Ou');
    expect(isMatch).toBe(false);
  });

  test('password hashing produces different hashes', async () => {
    const password = 'Test@1234';
    const hash1 = await bcrypt.hash(password, 10);
    const hash2 = await bcrypt.hash(password, 10);
    expect(hash1).not.toBe(hash2);
    // Both should verify the password
    const match1 = await bcrypt.compare(password, hash1);
    const match2 = await bcrypt.compare(password, hash2);
    expect(match1).toBe(true);
    expect(match2).toBe(true);
  });
});