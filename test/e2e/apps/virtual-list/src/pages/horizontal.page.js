<state cols="[]" />

<action name="onMount">
  const generated = [];
  for (let i = 0; i < 100; i++) {
    generated.push({ label: 'Col ' + i });
  }
  cols = generated;
</action>

<main>
  <h1 data-testid="horizontal-list-heading">VirtualList Horizontal</h1>
  <div data-testid="horizontal-ltr" dir="ltr" style="width: 400px; height: 100px;">
    <VirtualList orientation="horizontal" :item-width="100" :items="cols">
      <template data-ax-as="col">
        <div data-testid="horizontal-item" style="box-sizing: border-box; width: 100px; height: 100%; white-space: nowrap;">
          {{ col.label }}
        </div>
      </template>
    </VirtualList>
  </div>
  <div data-testid="horizontal-rtl" dir="rtl" style="width: 400px; height: 100px;">
    <VirtualList orientation="horizontal" :item-width="100" :items="cols">
      <template data-ax-as="col">
        <div data-testid="horizontal-item" style="box-sizing: border-box; width: 100px; height: 100%; white-space: nowrap;">
          {{ col.label }}
        </div>
      </template>
    </VirtualList>
  </div>
</main>
