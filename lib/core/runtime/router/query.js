/**
 * Converts one query value to a boolean or number when that loses nothing.
 *
 * `"true"` and `"false"` become booleans. Any other value becomes a number only
 * when `String(Number(value))` gives the same text back, so `"16"`, `"-1"` and
 * `"1.5"` are converted while `"01234"`, `"1.50"` and integers a double cannot
 * hold exactly (`"9007199254740993"`) stay strings (#2522).
 * @param {string} value - The decoded query value.
 * @returns {string|number|boolean} The converted value.
 */
export function coerceQueryValue(value) {
  if (value === 'true') return true;
  if (value === 'false') return false;
  const number = Number(value);
  if (Number.isFinite(number) && String(number) === value) return number;
  return value;
}

/**
 * Parses a query string into an object of converted values. A key that
 * appears more than once maps to an array of its values, in URL order.
 * @param {string|undefined} queryPart - Raw query string without the leading `?`.
 * @returns {Record<string, string|number|boolean|Array<string|number|boolean>>} Parsed query.
 */
export function parseQuery(queryPart) {
  const query = {};
  if (!queryPart) return query;
  for (const [key, raw] of new URLSearchParams(queryPart).entries()) {
    const value = coerceQueryValue(raw);
    if (!Object.prototype.hasOwnProperty.call(query, key)) {
      query[key] = value;
    } else if (Array.isArray(query[key])) {
      query[key] = [...query[key], value];
    } else {
      query[key] = [query[key], value];
    }
  }
  return query;
}
