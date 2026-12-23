// textarea → the width and the text its height was measured for.
const autosize_measured = new WeakMap();

app.directive('autosize', {
    mounted: async function (el) {
        autosize(el);
        await Vue.nextTick();
        autosize_update(el);
    },
    updated: autosize_update,
    unmounted: function (el) {
        autosize.destroy(el);
    }
});

// Measuring stops a page on its way to a note, and a card is rendered anew by the mouse
// that passes over it: only what changes the height is a reason.
function autosize_update(el)
{
    const measured = `${el.clientWidth} ${el.value}`;
    if (autosize_measured.get(el) !== measured) {
        autosize_measured.set(el, measured);
        autosize.update(el);
    }
}

html`
    <script src="https://unpkg.com/autosize@6.0.1/dist/autosize.min.js"></script>
`;
