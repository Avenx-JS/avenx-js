<state rows="[]" />

<action name="onMount">
  const generated = [];
  for (let i = 0; i < 5000; i++) {
    generated.push({ label: 'Row ' + i, height: 40 });
  }
  rows = generated;
</action>

<action name="replaceRows">
  const generated = [];
  for (let i = 0; i < 50; i++) {
    generated.push({ label: 'Row ' + i, height: args[0] });
  }
  rows = generated;
</action>

<main>
  <button @click="replaceRows(200)">Tall rows</button>
  <button @click="replaceRows(20)">Short rows</button>
  <h1 data-testid="virtual-list-heading">VirtualList Windowing</h1>
  <div data-testid="scroll-container" style="height: 400px; width: 400px;">
    <VirtualList :item-height="40" :items="rows">
      <template data-ax-as="row">
        <div data-testid="virtual-row" style="box-sizing: border-box; height: {{ row.height }}px;">
          {{ row.label }}
        </div>
      </template>
    </VirtualList>
  </div>
</main>
