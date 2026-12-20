import assert from 'node:assert/strict';
import '../helpers/register-happy-dom.js';
import { isResetDefault, rememberResetDefault, syncControlValue } from '../../lib/core/renderer/controlValue.js';

// Rebinding after an edit must preserve both the edit and the original defaults.
const select = document.createElement('select');
select.multiple = true;
select.innerHTML = '<option value="a">A</option><option value="b">B</option><option value="c">C</option>';
select.setAttribute('value', 'a,c');
rememberResetDefault(select);
syncControlValue(select, 'b');
rememberResetDefault(select);
const options = Array.from(select.options);
assert.deepEqual(options.map((option) => option.selected), [false, true, false]);
assert.deepEqual(options.map((option) => option.defaultSelected), [true, false, true]);
assert.ok(options.every((option) => isResetDefault(option, 'selected')));
assert.equal(isResetDefault(select, 'value'), false);

// A newly mounted field with the same name gets its own initial value.
const notes = document.createElement('textarea');
notes.name = 'notes';
notes.setAttribute('value', 'first');
rememberResetDefault(notes);
notes.setAttribute('value', 'second');
rememberResetDefault(notes);
assert.equal(notes.defaultValue, 'first');
assert.ok(isResetDefault(notes, 'textContent'));
const replacement = notes.cloneNode();
rememberResetDefault(replacement);
assert.equal(replacement.defaultValue, 'second');
