export const isTimeValue = (value: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(value);

/** Assist clock entry without rounding or replacing incomplete/invalid authored times. */
export const assistTimeInput = (value: string, caret = value.length, deleting = false) => {
  if (deleting) return { value, caret };
  const duplicateSeparator = /^(\d{1,2})::(\d{0,2})$/u.exec(value);
  if (duplicateSeparator)
    return {
      value: `${duplicateSeparator[1]}:${duplicateSeparator[2]}`,
      caret: caret > duplicateSeparator[1].length + 1 ? caret - 1 : caret,
    };
  if (value.includes(":")) {
    const short = /^(\d):(\d{2})$/u.exec(value);
    return short && caret > value.indexOf(":") + 1 ? { value: `0${value}`, caret: caret + 1 } : { value, caret };
  }
  if (!/^\d{0,4}$/u.test(value)) return { value, caret };
  const digits = value;
  const beforeCaret = Math.min(caret, digits.length);
  const displayed = digits.length < 2 ? digits : `${digits.slice(0, 2)}:${digits.slice(2)}`;
  return { value: displayed, caret: beforeCaret + (beforeCaret >= 2 ? 1 : 0) };
};
