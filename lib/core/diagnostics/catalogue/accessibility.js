/**
 * Accessibility diagnostic catalogue entries.
 */
export default {
  AVX_W65: {
    code: 'AVX_W65',
    name: 'CompilerA11yImageAlt',
    severity: 'warning',
    category: 'accessibility',
    summary: 'An <img> element is missing an alt attribute.',
    causes: [
      'An <img> tag was written without an alt attribute.'
    ],
    remedies: [
      'Provide an alt attribute describing the image, or alt="" if the image is decorative.',
      'Silence with "warnings": { "AVX_W65": "off" } in avenx.config.json if intentional.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w65'
  },
  AVX_W66: {
    code: 'AVX_W66',
    name: 'CompilerA11yInteractiveRole',
    severity: 'warning',
    category: 'accessibility',
    summary: 'An interactive event handler was placed on a non-interactive element without an accessible role or keyboard listener.',
    causes: [
      'A non-interactive element (such as <div> or <span>) defines @click but lacks an accessible role and keyboard access.'
    ],
    remedies: [
      'Use a native <button> element, or add role="button" and a keyboard event handler (@keydown).',
      'Silence with "warnings": { "AVX_W66": "off" } in avenx.config.json if intentional.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w66'
  },
  AVX_W67: {
    code: 'AVX_W67',
    name: 'CompilerA11yAnchorHref',
    severity: 'warning',
    category: 'accessibility',
    summary: 'An <a> element is missing an href attribute.',
    causes: [
      'An <a> tag is used without an href attribute (typically to trigger an action rather than navigate).'
    ],
    remedies: [
      'Provide a valid href attribute, or replace the anchor with a <button> element.',
      'Silence with "warnings": { "AVX_W67": "off" } in avenx.config.json if intentional.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w67'
  },
  AVX_W68: {
    code: 'AVX_W68',
    name: 'CompilerA11yFormLabel',
    severity: 'warning',
    category: 'accessibility',
    summary: 'A form control element has no associated label or accessible name.',
    causes: [
      'An <input>, <select>, or <textarea> element lacks an associated <label>, aria-label, or aria-labelledby attribute.'
    ],
    remedies: [
      'Associate a <label for="..."> with the control, wrap it in a <label>, or provide an aria-label attribute.',
      'Silence with "warnings": { "AVX_W68": "off" } in avenx.config.json if intentional.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w68'
  },
  AVX_W69: {
    code: 'AVX_W69',
    name: 'CompilerA11yButtonName',
    severity: 'warning',
    category: 'accessibility',
    summary: 'A <button> element has no accessible name.',
    causes: [
      'A <button> element contains no text content or descriptive child elements, and lacks an aria-label or aria-labelledby attribute.'
    ],
    remedies: [
      'Add visible text content inside the <button>, or provide an aria-label or aria-labelledby attribute.',
      'Silence with "warnings": { "AVX_W69": "off" } in avenx.config.json if intentional.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w69'
  },
  AVX_W70: {
    code: 'AVX_W70',
    name: 'CompilerA11yPositiveTabindex',
    severity: 'warning',
    category: 'accessibility',
    summary: 'An element specifies a positive tabindex value.',
    causes: [
      'An element has a tabindex greater than zero, which disrupts the natural keyboard tab navigation sequence.'
    ],
    remedies: [
      'Use tabindex="0" to place the element in natural tab order, or tabindex="-1" for programmatic focus.',
      'Silence with "warnings": { "AVX_W70": "off" } in avenx.config.json if intentional.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w70'
  },
  AVX_W72: {
    code: 'AVX_W72',
    name: 'CompilerA11yAriaUnknownRole',
    severity: 'warning',
    category: 'accessibility',
    summary: 'An element specifies an unknown or invalid WAI-ARIA role.',
    causes: [
      'An element has a role attribute with a value that is not recognized in the WAI-ARIA 1.2 specification.',
      'An element uses an abstract WAI-ARIA role, which is not permitted for authoring.'
    ],
    remedies: [
      'Use a valid non-abstract WAI-ARIA role (such as role="button", role="dialog", role="status").',
      'Silence with "warnings": { "AVX_W72": "off" } in avenx.config.json if intentional.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w72'
  },
  AVX_W73: {
    code: 'AVX_W73',
    name: 'CompilerA11yAriaUnknownAttribute',
    severity: 'warning',
    category: 'accessibility',
    summary: 'An element specifies an unknown or invalid aria-* attribute.',
    causes: [
      'An element has an aria-* attribute that is not defined in the WAI-ARIA 1.2 specification.',
      'A typographical error in an ARIA property or state name (such as "aria-labeledby" instead of "aria-labelledby").'
    ],
    remedies: [
      'Verify the spelling of the aria-* attribute against the WAI-ARIA 1.2 specification.',
      'Silence with "warnings": { "AVX_W73": "off" } in avenx.config.json if intentional.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w73'
  },
  AVX_W74: {
    code: 'AVX_W74',
    name: 'CompilerA11yAriaInvalidValue',
    severity: 'warning',
    category: 'accessibility',
    summary: 'An aria-* attribute received an invalid value for its expected data type.',
    causes: [
      'A boolean or tristate ARIA attribute was given a value other than "true", "false", or "mixed".',
      'An ARIA attribute requiring a predefined token received an unrecognized token string.',
      'A numeric ARIA attribute was assigned a non-numeric string.'
    ],
    remedies: [
      'Provide a valid value matching the ARIA specification type requirements (e.g. aria-hidden="true" or "false").',
      'Silence with "warnings": { "AVX_W74": "off" } in avenx.config.json if intentional.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w74'
  },
  AVX_W75: {
    code: 'AVX_W75',
    name: 'CompilerA11yAriaHiddenFocusable',
    severity: 'warning',
    category: 'accessibility',
    summary: 'A focusable element is hidden from assistive technologies via aria-hidden="true".',
    causes: [
      'An interactive element (such as <button>, <input>, <a> with href, or element with tabindex >= 0) has aria-hidden="true" or is a descendant of an element with aria-hidden="true".'
    ],
    remedies: [
      'Remove aria-hidden="true" or remove the element from the keyboard navigation flow using tabindex="-1" or inert.',
      'Silence with "warnings": { "AVX_W75": "off" } in avenx.config.json if intentional.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w75'
  },
  AVX_W83: {
    code: 'AVX_W83',
    name: 'CompilerA11yIframeName',
    severity: 'warning',
    category: 'accessibility',
    summary: 'An iframe has no accessible name.',
    causes: [
      'An <iframe> has no non-empty title, aria-label or aria-labelledby attribute.'
    ],
    remedies: [
      'Add a title describing the frame contents, or provide aria-label or aria-labelledby.',
      'Silence with "warnings": { "AVX_W83": "off" } in avenx.config.json if intentional.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w83'
  },
  AVX_W84: {
    code: 'AVX_W84',
    name: 'CompilerA11yAutofocus',
    severity: 'warning',
    category: 'accessibility',
    summary: 'An element uses the autofocus attribute, which moves focus on load.',
    causes: [
      'An element specifies the autofocus attribute, which jumps keyboard and screen-reader focus on page load before the user has oriented. Elements inside <@portal trap-focus> are exempt because autofocus selects initial modal focus.'
    ],
    remedies: [
      'Remove autofocus and manage focus explicitly in onMount or an action when appropriate.',
      'Use <@portal trap-focus> for modal dialogs, or silence with "warnings": { "AVX_W84": "off" } in avenx.config.json when intentional.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w84'
  },
  AVX_W85: {
    code: 'AVX_W85',
    name: 'CompilerA11yAccesskey',
    severity: 'warning',
    category: 'accessibility',
    summary: 'An element uses the accesskey attribute, which can conflict with browser and assistive-technology shortcuts.',
    causes: [
      'An element specifies the accesskey attribute, whose modifier keys vary across browsers and platforms and often collide with screen-reader or browser shortcuts.'
    ],
    remedies: [
      'Remove accesskey and prefer visible controls or an explicit @keydown handler.',
      'Silence with "warnings": { "AVX_W85": "off" } in avenx.config.json if intentional.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w85'
  },
  AVX_W89: {
    code: 'AVX_W89',
    name: 'CompilerA11yIdrefMissing',
    severity: 'warning',
    category: 'accessibility',
    summary: 'An idref attribute such as for, aria-labelledby or aria-describedby names an id that no template in the project declares.',
    causes: [
      'The id in for, aria-labelledby, aria-describedby, aria-controls, aria-owns, aria-details, aria-errormessage, aria-flowto or aria-activedescendant is misspelled, or the element it named was removed or renamed.',
      'One token of a space-separated aria-labelledby or aria-describedby list names an id that does not exist.',
      'The id is rendered outside Avenx templates and index.html, for example by a script or a third-party widget, where the compiler cannot see it.'
    ],
    remedies: [
      'Correct the reference to the id of the element it is meant to name, or add that id to the element.',
      'For a dynamic reference, bind or interpolate it; interpolated references and templates with an interpolated id are not checked.',
      'Silence with "warnings": { "AVX_W89": "off" } (or the rule name "idref-target") in avenx.config.json when the id is rendered outside Avenx.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w89'
  },
  AVX_W95: {
    code: 'AVX_W95',
    name: 'CompilerA11yChartName',
    severity: 'warning',
    category: 'accessibility',
    summary: 'A chart from @avenx/charts has no accessible name.',
    causes: [
      'A ChartLine, ChartBar or ChartArea tag, or its <chart.line> shorthand, has no non-empty title, aria-label or aria-labelledby, so a screen reader announces only the kind of chart.'
    ],
    remedies: [
      'Add a title saying what the chart shows, such as title="Revenue by month", or provide aria-label or aria-labelledby.',
      'Silence with "warnings": { "AVX_W95": "off" } (or the rule name "chart-name") in avenx.config.json if intentional.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w95'
  },
  AVX_W102: {
    code: 'AVX_W102',
    name: 'A11yAriaRoleAttribute',
    severity: 'warning',
    category: 'accessibility',
    summary: 'A rendered element has an ARIA property that is not supported by its role.',
    causes: [
      'A state or property was applied to a role that does not support it, for example aria-checked on a dialog.'
    ],
    remedies: [
      'Move the state or property to an element whose role supports it, or select the role that matches the element.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w102'
  },
  AVX_W103: {
    code: 'AVX_W103',
    name: 'A11yDialogName',
    severity: 'warning',
    category: 'accessibility',
    summary: 'A rendered dialog has no accessible name.',
    causes: [
      'A dialog has no non-empty aria-label or aria-labelledby that resolves to rendered text.'
    ],
    remedies: [
      'Add an aria-label or point aria-labelledby at a rendered heading or other non-empty label.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w103'
  }
};
