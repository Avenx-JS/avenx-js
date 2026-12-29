<!--
  The owner of two <@portal> blocks. Its own markup stays where it is mounted,
  and what is inside a block still reads this component's props. The first
  block, behind the owner's own <@if>, renders into an element the components
  page declares outside this component. The second renders into <body>, which
  is still there after the router has left the page.
-->
<state shown="true" />
<action name="toggle">shown = !shown;</action>

<article data-testid="portal-owner">
  <h3>owner of {{ props.title }}</h3>
  <button data-testid="toggle-portal" @click="toggle()">toggle portal</button>
  <@if shown>
    <@portal to="#parity-portal-target">
      <p data-testid="portalled">portalled from {{ props.title }}</p>
    </@portal>
  </@if>
  <@portal to="body">
    <p data-testid="portalled-to-body">in the body from {{ props.title }}</p>
  </@portal>
</article>
