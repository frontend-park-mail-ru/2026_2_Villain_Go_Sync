import type { JsonValue } from './keys';

const { rawJSON } = JSON as JSON & { rawJSON?: (text: string) => object };

/**
 * Сохраняет исходную запись чисел для повторной сериализации без округления.
 * @param text Значение из редактора или ответ OnlineConf.
 * @returns Разобранные данные.
 */
export function parseConfigJSON(text: string): JsonValue {
  return JSON.parse(text, (_key, value: unknown, context?: { source?: string }) => {
    if (typeof value !== 'number') { return value; }
    if (!Number.isFinite(value)) { throw new SyntaxError(); }
    const source = context?.source;
    if (source && source !== String(value) && rawJSON) { return rawJSON(source); }
    if ((!rawJSON || !source) && Number.isInteger(value) && !Number.isSafeInteger(value)) {
      throw new RangeError('Этот браузер не может сохранить такое число без потери точности.');
    }
    return value;
  }) as JsonValue;
}
