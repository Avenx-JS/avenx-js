<!--
  Constructs that only exist on the string renderer, and the string
  renderer's known gaps.

  Every construct here is one the IR refuses (AVX_W47): a template ref,
  declarative validation, a scoped slot outlet's <template>, a dynamic
  component, a dynamic attribute name. Any one of them sends the whole page
  through the string path, so the other pages compile and this one is the
  string renderer's half of the comparison.

  The sections ending in `-on-string-path`, and `dynamic-attribute-update`, pin
  defects rather than demonstrate practice. Each construct works on a compiled
  page and not here, in either build. specs/build/construct-parity.spec.js
  drives them under test.fail(), so a fix turns the run red until the pin is
  removed.
-->
<state attrName="'data-tone'" attrValue="'warm'" color="'rgb(255, 0, 0)'" refReport="'unread'" username="''" currentView="ProfileCard" owner="'Ada'" note="'typed before mount'" optIn="true" cityCode="'b'" period="null" status="'idle'" outsideArmed="false" outsideHits="0" timedText="''" timedSeen="''" debounced="0" throttled="0" heard="''" listRows="[{ id: 1, label: 'first' }, { id: 2, label: 'second' }]" picked="null" />

<action name="change">attrValue = 'cool'; color = 'rgb(0, 0, 255)';</action>
<action name="readRef">refReport = this.$refs.probe.dataset.mark + '/' + this.$refs.probe.tagName.toLowerCase();</action>
<action name="showSettings">currentView = 'SettingsCard';</action>
<action name="rename">owner = 'Grace';</action>
<action name="cycleStatus">
  status = status === 'idle' ? 'done' : status === 'done' ? 'cancelled' : status === 'cancelled' ? 'unknown' : 'idle';
</action>
<action name="addRow">listRows.push({ id: 3, label: 'third' });</action>
<action name="pickRow">picked = args[0];</action>
<action name="onOutside">if (outsideArmed) { outsideHits = outsideHits + 1; outsideArmed = false; }</action>

<main>
  <h1 data-testid="heading">String renderer</h1>
  <button data-testid="change" @click="change()">change</button>
  <button data-testid="show-settings" @click="showSettings()">settings</button>
  <button data-testid="rename" @click="rename()">rename</button>

  <section data-construct="dynamic-attribute-names">
    <span data-testid="dynamic-attr" :[attrName]="attrValue">dynamic</span>
  </section>

  <section data-construct="ref">
    <span data-testid="probe" data-ax-ref="probe" data-mark="marked">probe</span>
    <button data-testid="read-ref" @click="readRef()">read</button>
    <p data-testid="ref-report">{{ refReport }}</p>
  </section>

  <form data-construct="validate">
    <input name="username" data-ax-bind="username" data-ax-validate="required|min:4" data-testid="username" aria-label="username" />
    <textarea data-ax-bind="note" aria-label="Details"></textarea>
    <input type="checkbox" data-ax-bind="optIn" aria-label="Opt in" />
    <input type="radio" name="period" value="month" data-ax-bind="period" aria-label="Monthly" />
    <input type="radio" name="period" value="year" data-ax-bind="period" aria-label="Yearly" />
    <p data-testid="period">{{ JSON.stringify(period) }}</p>
    <select data-ax-bind="cityCode" aria-label="Location">
      <option value="a">A</option>
      <option value="b">B</option>
    </select>
    <button type="reset">Reset</button>
    <p data-testid="name-state">{{ username }}</p>
    <p data-testid="more-state">{{ note }}/{{ optIn }}/{{ cityCode }}</p>
    <p data-testid="username-error">{{ state.$validation?.errors?.username?.[0] || 'no error' }}</p>
    <p data-testid="form-valid">{{ state.$validation?.isValid ? 'valid' : 'invalid' }}</p>
  </form>

  <section data-construct="scoped-slot">
    <ScopedList>
      <template data-slot-props="row">
        <p data-testid="scoped-row">{{ row.label }} x{{ row.count }}</p>
      </template>
    </ScopedList>
    <div data-testid="scoped-empty"><ScopedList /></div>
  </section>

  <!-- The page owns these itself: a child component would compile to a render program. -->
  <section data-construct="portal-on-string-path">
    <div data-testid="portal-target" id="parity-string-portal-target"></div>
    <@portal to="#parity-string-portal-target">
      <p data-testid="portalled">portalled from {{ owner }}</p>
    </@portal>
    <@portal to="body">
      <p data-testid="portalled-to-body">in the body from {{ owner }}</p>
    </@portal>
  </section>

  <section data-construct="dynamic-component">
    <Component :is="{{ currentView }}" owner="{{ owner }}" />
    <div data-testid="quoted-dynamic">
      <Component :is='{{ currentView === "SettingsCard" ? "SettingsCard" : "ProfileCard" }}' :owner="owner" />
    </div>
  </section>

  <section data-construct="component-key-on-string-path">
    <DraftCard :owner="owner" :key="owner"><i data-testid="keyed-slot">{{ owner }}</i></DraftCard>
    <DraftCard :owner="owner" key="fixed" />
  </section>

  <section data-construct="prop-binding-on-string-path">
    <button data-testid="add-row" @click="addRow()">add</button>
    <data-list data-testid="list" .rows="listRows" @row-select="pickRow(event.detail)"></data-list>
    <late-list data-testid="late" .rows="listRows"></late-list>
    <@for row in listRows key="row.id"><data-list data-testid="row-list" .rows="[row]"></data-list></@for>
    <p data-testid="picked">{{ picked ? picked.label : 'none' }}</p>
    <p data-testid="same">{{ picked === listRows[0] }}</p>
  </section>

  <!-- Known gaps. -->

  <section data-construct="dynamic-attribute-update">
    <span data-testid="dynamic-attr" :[attrName]="attrValue">dynamic</span>
  </section>

  <section data-construct="style-on-string-path">
    <p data-testid="styled" data-ax-style="{{ { color: color } }}">styled</p>
  </section>

  <section data-construct="textarea-on-string-path">
    <textarea data-testid="note" data-ax-bind="note" aria-label="note"></textarea>
  </section>

  <form data-construct="bind-with-listener-on-string-path">
    <input aria-label="Name" data-ax-bind="owner" @input="heard = owner" />
    <button type="reset">Reset</button>
    <p data-testid="heard">{{ owner }}/{{ heard }}</p>
  </form>

  <section data-construct="template-slot-on-string-path">
    <FrameCard data-props-title="'wrapped'">
      <template slot="footer"><b data-testid="wrapped-first">first wrapped</b></template>
    </FrameCard>
  </section>

  <section data-construct="interpolated-editable-on-string-path">
    <h2 contenteditable="true" data-ax-bind="owner">{{ owner }}</h2>
    <input aria-label="External edit with interpolation" data-ax-bind="owner" />
  </section>

  <section data-construct="editable-on-string-path">
    <h2 contenteditable="true" data-ax-bind="owner"></h2>
    <input aria-label="External edit" data-ax-bind="owner" />
  </section>

  <section data-construct="switch-on-string-path">
    <button data-testid="cycle-status" @click="cycleStatus()">cycle</button>
    <@switch status>
      <@case 'idle'><span data-testid="switch-branch">Idle</span></@case>
      <@case 'done', 'cancelled'><span data-testid="switch-branch">Finished</span></@case>
      <@default><span data-testid="switch-branch">Other</span></@default>
    </@switch>
    <p data-testid="after-switch">after the switch</p>
  </section>

  <section data-construct="event-outside-on-string-path">
    <button data-testid="outside-open" @click="outsideArmed = true">open</button>
    <div data-testid="outside-panel" @click.outside="onOutside()">
      <button data-testid="outside-inside">inside</button>
    </div>
    <button data-testid="outside-other">other</button>
    <p data-testid="outside-state">{{ outsideArmed ? 'open' : 'closed' }}/{{ outsideHits }}</p>
  </section>
  <section data-construct="event-timing-on-string-path">
    <input
      data-testid="timing-input"
      aria-label="Timed"
      data-ax-bind="timedText"
      @input.debounce(1000)="debounced = debounced + 1; timedSeen = timedText"
      @keyup.throttle(1000)="throttled = throttled + 1"
    />
    <p data-testid="timing-state">{{ timedText }}/{{ timedSeen }}/{{ debounced }}/{{ throttled }}</p>
  </section>
</main>
