import cart from '../global/cart.bridge.js';

<p>{{ cart.items.length }} items for {{ cart.total }}</p>
<p>Coupon: {{ cart.coupon }}</p>
<button @click="cart.add({ price: 4 })">Add item</button>
