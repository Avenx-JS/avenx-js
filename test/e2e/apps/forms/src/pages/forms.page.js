<state name="Ada" bio="" subscribed="false" fruits="['apple']" plan="free" city="berlin" age="7" volume="50" cities="['Paris, France']" ticker="0" username="" email="" password="" submittedData="null" />

<action name="bumpTicker"> state.ticker = state.ticker + 1; </action>

<action name="renameFromCode"> state.name = 'Grace'; </action>

<action name="ageFromCode"> state.age = 30; </action>

<action name="citiesFromCode"> state.cities = ['lisbon']; </action>

<action name="handleSubmit">
  event.preventDefault();
  if (!state.$validation.isValid) {
    return;
  }
  state.submittedData = {
    username: state.username,
    email: state.email,
    password: state.password
  };
</action>

<main>
  <h1 data-testid="heading">Forms</h1>

  <!-- Text: binds through `value`, listens for `input`. -->
  <label for="name-input">Name</label>
  <input id="name-input" type="text" data-ax-bind="name" data-testid="name-input" @keydown.enter="bumpTicker()" />
  <p data-testid="name-output">{{ name }}</p>

  <!-- Textarea: same channel as text. -->
  <textarea data-ax-bind="bio" data-testid="bio-input"></textarea>
  <p data-testid="bio-output">{{ bio }}</p>

  <!-- Checkbox bound to a boolean: binds through `checked`. -->
  <input type="checkbox" data-ax-bind="subscribed" data-testid="subscribed-input" />
  <p data-testid="subscribed-output">{{ subscribed }}</p>

  <!-- Checkbox group bound to an array: membership drives `checked`. -->
  <input type="checkbox" value="apple" data-ax-bind="fruits" data-testid="fruit-apple" />
  <input type="checkbox" value="banana" data-ax-bind="fruits" data-testid="fruit-banana" />
  <p data-testid="fruits-output">{{ fruits.join(',') }}</p>

  <!-- Radio group: one bound value shared by the group. -->
  <input type="radio" name="plan" value="free" data-ax-bind="plan" data-testid="plan-free" />
  <input type="radio" name="plan" value="pro" data-ax-bind="plan" data-testid="plan-pro" />
  <p data-testid="plan-output">{{ plan }}</p>

  <!-- Select: binds through `value`, listens for `change`. -->
  <select data-ax-bind="city" data-testid="city-input">
    <option value="berlin">Berlin</option>
    <option value="lisbon">Lisbon</option>
    <option value="oslo">Oslo</option>
  </select>
  <p data-testid="city-output">{{ city }}</p>

  <!-- Number and range: write the element's numeric value, null when empty. -->
  <label for="age-input">Age</label>
  <input id="age-input" type="number" data-ax-bind="age" data-testid="age-input" />
  <p data-testid="age-output">{{ JSON.stringify(age) }} {{ typeof age }}</p>
  <button data-testid="age-from-code" @click="ageFromCode()">Age from code</button>

  <label for="volume-input">Volume</label>
  <input id="volume-input" type="range" min="0" max="100" data-ax-bind="volume" data-testid="volume-input" />
  <p data-testid="volume-output">{{ JSON.stringify(volume) }} {{ typeof volume }}</p>

  <!-- Multiple select bound to an array: every selected value, in order. -->
  <label for="cities-input">Cities</label>
  <select id="cities-input" multiple data-ax-bind="cities" data-testid="cities-input">
    <option value="berlin">Berlin</option>
    <option value="lisbon">Lisbon</option>
    <option value="oslo">Oslo</option>
    <option value="Paris, France">Paris</option>
  </select>
  <p data-testid="cities-output">{{ JSON.stringify(cities) }}</p>
  <button data-testid="cities-from-code" @click="citiesFromCode()">Cities from code</button>

  <!-- Unrelated state, used to force a patch while a field holds focus. -->
  <p data-testid="ticker">{{ ticker }}</p>
  <button data-testid="rename" @click="renameFromCode()">Rename from code</button>

  <!-- Declarative Form Validation Section -->
  <hr />
  <h2>Declarative Validation</h2>
  <form @submit="handleSubmit">
    <div class="field-group">
      <label for="username">Username</label>
      <input
        id="username"
        name="username"
        data-ax-bind="username"
        data-ax-validate="required|min:4|alphanumeric"
        data-testid="username-input"
      />
      <span data-testid="username-error" data-ax-show="state.$validation?.errors?.username?.length > 0">
        {{ state.$validation?.errors?.username?.[0] }}
      </span>
    </div>

    <div class="field-group">
      <label for="email">Email</label>
      <input
        id="email"
        name="email"
        data-ax-bind="email"
        data-ax-validate="required|email"
        data-testid="email-input"
      />
      <span data-testid="email-error" data-ax-show="state.$validation?.errors?.email?.length > 0">
        {{ state.$validation?.errors?.email?.[0] }}
      </span>
    </div>

    <div class="field-group">
      <label for="password">Password</label>
      <input
        type="password"
        id="password"
        name="password"
        data-ax-bind="password"
        data-ax-validate="required|min:8"
        data-testid="password-input"
      />
      <span data-testid="password-error" data-ax-show="state.$validation?.errors?.password?.length > 0">
        {{ state.$validation?.errors?.password?.[0] }}
      </span>
    </div>

    <button type="submit" data-testid="submit-btn" data-ax-disabled="!state.$validation.isValid">
  Submit
</button>
  </form>

  <div data-testid="success-output" data-ax-show="state.submittedData !== null">
    Form submitted successfully: <span data-testid="output-username">{{ state.submittedData?.username }}</span>
  </div>
</main>