<!--
  Component constructs on a page that compiles to a render program: static
  nesting to a grandchild, props, the default, named, fallback and
  <template slot> forms of slot projection, and <@portal>. Scoped slots and
  <Component :is> cannot be lowered and live on the string-path page.
-->
<state title="'Quarterly'" listRows="[{ id: 1, label: 'first' }, { id: 2, label: 'second' }]" picked="null" />
<action name="rename">title = 'Annual';</action>
<action name="addRow">listRows.push({ id: 3, label: 'third' });</action>
<action name="pickRow">picked = args[0];</action>

<main>
  <h1 data-testid="heading">Components</h1>
  <button data-testid="rename" @click="rename()">rename</button>

  <section data-construct="nesting-and-props">
    <FrameCard title="{{ title }}" />
  </section>

  <section data-construct="portal">
    <div data-testid="portal-target" id="parity-portal-target"></div>
    <PortalCard title="{{ title }}" />
  </section>

  <section data-construct="slots">
    <FrameCard title="slotted">
      <p data-testid="projected-body">projected into the default slot</p>
      <p slot="footer" data-testid="projected-footer">projected into the footer</p>
    </FrameCard>
    <!-- The <template slot> wrapper: both elements land in the named slot. -->
    <FrameCard data-props-title="'wrapped'">
      <template slot="footer">
        <b data-testid="wrapped-first">first wrapped</b>
        <i data-testid="wrapped-second">second wrapped</i>
      </template>
    </FrameCard>
  </section>

  <section data-construct="prop-binding">
    <button data-testid="add-row" @click="addRow()">add</button>
    <data-list data-testid="list" .rows="listRows" @row-select="pickRow(event.detail)"></data-list>
    <late-list data-testid="late" .rows="listRows"></late-list>
    <@for row in listRows key="row.id"><data-list data-testid="row-list" .rows="[row]"></data-list></@for>
    <p data-testid="picked">{{ picked ? picked.label : 'none' }}</p>
    <p data-testid="same">{{ picked === listRows[0] }}</p>
  </section>

  <section data-construct="component-key">
    <DraftCard :owner="title" :key="title"><i data-testid="keyed-slot">{{ title }}</i></DraftCard>
    <DraftCard :owner="title" key="fixed" />
  </section>
</main>
