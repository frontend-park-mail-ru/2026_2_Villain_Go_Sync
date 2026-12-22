import { getProfileFieldError } from '@hirenoon/validation';

/**
 * @param value Телефон из профиля или поля ввода.
 * @returns Российский номер с разделителями или исходное значение для других форматов.
 */
export function formatProfilePhone(value: string): string {
  if (getProfileFieldError('phone', value)) { return value; }
  const digits = value.replace(/[\s()-]/g, '');
  if (!/^(?:\+?7|8)\d{10}$/.test(digits)) { return value; }
  return '+7 ' + digits.slice(-10).replace(/(\d{3})(\d{3})(\d{2})(\d{2})/, '$1 $2-$3-$4');
}
