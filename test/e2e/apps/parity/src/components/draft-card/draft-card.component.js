<!--
  Holds state of its own, so a rebuilt instance can be told from an updated one.
-->
<state edits="0" />
<action name="edit">state.edits++;</action>
<div data-testid="draft-card">
  <p data-testid="draft">{{ props.owner }}: {{ edits }} edits</p>
  <button data-testid="edit" @click="edit()">edit</button>
  <slot></slot>
</div>
