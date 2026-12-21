<!--
  Compiled form validation across <@if>, <@for>, and custom JSON messages.
  Every page in the forms app compiles without AVX_W47.
-->
<state showExtra="true" rows="[{ id: 1, name: '' }, { id: 2, name: '' }]" nextId="3" />

<action name="toggleExtra">
  state.showExtra = !state.showExtra;
</action>

<action name="addRow">
  state.rows = [...state.rows, { id: state.nextId, name: '' }];
  state.nextId = state.nextId + 1;
</action>

<action name="removeFirst">
  state.rows = state.rows.slice(1);
</action>

<main>
  <h1 data-testid="heading">Block validation</h1>
  <p data-testid="form-valid">{{ $validation?.isValid ? 'valid' : 'invalid' }}</p>

  <button type="button" data-testid="toggle-extra" @click="toggleExtra()">Toggle extra</button>
  <button type="button" data-testid="add-row" @click="addRow()">Add row</button>
  <button type="button" data-testid="remove-first" @click="removeFirst()">Remove first</button>

  <form>
    <@if showExtra>
      <label for="extra-field">Extra</label>
      <input
        id="extra-field"
        name="extra"
        data-ax-validate="required|min:3"
        data-ax-validate-messages='{"required":"Extra is required!","min":"Extra needs 3 chars"}'
        data-testid="extra-input"
      />
      <span data-testid="extra-error">{{ $validation?.errors?.extra?.[0] || '' }}</span>
    </@if>

    <@for row in rows key="row.id">
      <div data-testid="row-{{ row.id }}">
        <label for="guest-{{ row.id }}">Guest {{ row.id }}</label>
        <input
          id="guest-{{ row.id }}"
          name="guest{{ row.id }}"
          data-ax-validate="required"
          data-testid="guest-input-{{ row.id }}"
        />
        <span data-testid="guest-error-{{ row.id }}">{{ $validation?.errors?.['guest' + row.id]?.[0] || '' }}</span>
      </div>
    </@for>
  </form>
</main>
