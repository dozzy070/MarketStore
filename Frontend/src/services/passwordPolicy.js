export const PASSWORD_POLICY_MESSAGE =
  'Use at least 6 characters, including an uppercase letter, a lowercase letter, a number, and a symbol.';

export const isPasswordValid = (password) =>
  password.length >= 6 &&
  /[a-z]/.test(password) &&
  /[A-Z]/.test(password) &&
  /\d/.test(password) &&
  /[^A-Za-z0-9\s]/.test(password);
