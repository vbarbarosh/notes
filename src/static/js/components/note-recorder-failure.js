// The line of a recorder that recorded nothing: the reason, and another try.

app.component('note-recorder-failure', {
    props: {
        text: {type: String, required: true},
    },
    emits: ['try-again', 'close'],
    template: `
        <div class="note-recorder-bar failed" role="alert">
            <i class="ti ti-alert-triangle" aria-hidden="true" />
            <div class="note-recorder-text">{{ text }}</div>
            <div class="note-recorder-buttons">
                <button v-on:click="click_try_again" class="note-recorder-button" type="button">Try again</button>
                <button v-on:click="click_close" class="note-recorder-button" type="button">Close</button>
            </div>
        </div>
    `,
    methods: {
        click_try_again: function () {
            this.$emit('try-again');
        },
        click_close: function () {
            this.$emit('close');
        },
    },
});
