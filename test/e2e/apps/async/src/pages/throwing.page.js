<state userId="''" message="''" />

<resource name="user">
  if (!userId) throw new Error('No user selected');
  return Promise.resolve('User ' + userId);
</resource>

<action name="select">
  userId = '1';
</action>

<action name="clear">
  userId = '';
  message = 'cleared';
</action>

<div>
  <button @click="select()">Select user</button>
  <button @click="clear()">Clear user</button>
  <p>{{ message }}</p>
  <@errorBoundary>
    <@fallback as="err"><i>{{ err.message }}</i></@fallback>
    <@suspense>
      <@fallback>Loading</@fallback>
      <b>{{ user }}</b>
    </@suspense>
  </@errorBoundary>
</div>
