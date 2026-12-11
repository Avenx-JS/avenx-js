<!-- child.component.js -->
<action name="fire">
  this.$emit('saved', { ok: true });
</action>

<div><button @click="fire()">save</button></div>
