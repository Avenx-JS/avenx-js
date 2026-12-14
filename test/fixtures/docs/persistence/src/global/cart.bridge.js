import { bridge } from 'avenx-core/runtime';

export default bridge({
  state: { items: [], coupon: null },

  get total() {
    return this.items.reduce((sum, item) => sum + item.price, 0);
  },

  add(item) {
    this.items.push(item);
  },
});
