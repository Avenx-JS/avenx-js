<!--
  A required checkbox and a required radio group, each with its error shown.
  A real click fires click, input and change in turn. The binding writes state
  on change, so validating on the earlier events used to re-render with the old
  state and undo the toggle.
-->
<state terms="false" tier="" />

<main>
  <h1 data-testid="heading">Checkable validation</h1>

  <label for="terms">Accept terms</label>
  <input type="checkbox" id="terms" name="terms" data-ax-bind="terms" data-ax-validate="required" data-testid="terms-input" />
  <p data-testid="terms-output">{{ terms }}</p>
  <span data-testid="terms-error" data-ax-show="state.$validation?.errors?.terms?.length > 0">
    {{ state.$validation?.errors?.terms?.[0] }}
  </span>

  <input type="radio" name="tier" value="basic" data-ax-bind="tier" data-ax-validate="required" data-testid="tier-basic" />
  <input type="radio" name="tier" value="gold" data-ax-bind="tier" data-ax-validate="required" data-testid="tier-gold" />
  <p data-testid="tier-output">{{ tier }}</p>
  <span data-testid="tier-error" data-ax-show="state.$validation?.errors?.tier?.length > 0">
    {{ state.$validation?.errors?.tier?.[0] }}
  </span>
</main>
