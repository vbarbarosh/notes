// What did not work, said where it is seen and can be tried again. Any page or
// component calls failures_add({key, title, error, retry}); a failure stays until
// it is closed, a new try works, or failures_remove(key) is called.

const failures_list = Vue.reactive([]);
let failures_uid_seq = 0;

// `retry`, when there is one, is called by the button Try again, which `retry_label`
// may name otherwise. A failure with the key of one shown takes its place.
function failures_add({key, title, error, retry = null, retry_label = 'Try again'})
{
    console.error(error);
    const failure = {key, title, reason: failure_reason(error), retry, retry_label, is_retrying: false};
    const shown = failures_list.find(v => v.key === key);
    if (shown) {
        Object.assign(shown, failure);
        return;
    }
    failures_list.push({uid: ++failures_uid_seq, ...failure});
}

// One that is being tried again says so, and stays till that try has ended.
function failures_remove(key)
{
    const index = failures_list.findIndex(v => (v.key === key) && !v.is_retrying);
    if (index !== -1) {
        failures_list.splice(index, 1);
    }
}

// In the server's own words when it has some, for they tell what to change.
function failure_reason(error)
{
    if (error?.response) {
        const message = server_message(error.response.data) || `The server answered ${error.response.status}`;
        return message === 'Not Found' ? 'The note is no longer on the server' : message;
    }
    if (error?.isAxiosError) {
        return 'The server did not answer';
    }
    return String(error?.message || error);
}

// {error: '…'}, the same as text, or a plain text. A page, which a proxy may
// send in place of an answer, says nothing here.
function server_message(data)
{
    let value = data;
    try {
        value = JSON.parse(data);
    }
    catch {
        // Not a JSON text.
    }
    const text = value?.error ?? value;
    return (typeof text === 'string') && !/^\s*</.test(text) ? text.trim() : '';
}

// What fails where nobody has thought of it is told as well.
app.config.errorHandler = function (error) {
    failures_add({key: 'unforeseen', title: 'That did not work', error});
};

app.component('failures-panel', {
    template: `
        <transition-group name="failures-panel" tag="div" class="failures-panel" role="alert">
            <div v-for="failure in failures" v-bind:key="failure.uid" class="failures-panel-item">
                <div>
                    <div class="failures-panel-row">
                        <i class="ti ti-alert-triangle" aria-hidden="true" />
                        <div class="failures-panel-text">
                            <div v-bind:title="failure.title" class="failures-panel-title">{{ failure.title }}</div>
                            <div v-bind:title="failure.reason" class="failures-panel-reason">{{ failure.is_retrying ? 'Trying again…' : failure.reason }}</div>
                        </div>
                        <button v-if="failure.retry" v-on:click="click_try_again(failure)" type="button">{{ failure.retry_label }}</button>
                        <button v-on:click="click_icon_x(failure)" type="button" title="Close"><i class="ti ti-x" aria-hidden="true" /></button>
                    </div>
                </div>
            </div>
        </transition-group>
    `,
    data: function () {
        return {failures: failures_list};
    },
    methods: {
        click_try_again: async function (failure) {
            if (failure.is_retrying) {
                return;
            }
            failure.is_retrying = true;
            try {
                await failure.retry();
            }
            catch (error) {
                failures_add({...failure, error});
            }
            // Still so when it has not failed once more.
            if (failure.is_retrying) {
                this.click_icon_x(failure);
            }
        },
        click_icon_x: function (failure) {
            failure.is_retrying = false;
            failures_remove(failure.key);
        },
    },
});

css`
    /* In the lower left corner when what stands at the right leaves room for it;
       else above the list of uploads, right of a player at the left edge, there
       above the others, above all of them, or below the player and above the
       others. Where none has room it stands over them; that must not be a place
       of its own, and theme.css says why. */
    .failures-panel {
        position: fixed;
        left: 18px;
        right: calc(max(anchor(--mini-player left, 8px), anchor(--youtube-player left, 8px), anchor(--uploads-panel left, 8px)) + 10px);
        bottom: 18px;
        justify-self: start;
        position-try-fallbacks: --failures-above-uploads, --failures-right-of-player, --failures-right-above-others, --failures-above-all, --failures-below-player;
        z-index: 1200;
        width: min(460px, calc(100vw - 36px));
        max-height: 60vh;
        overflow-y: auto;
        border-radius: 10px;
    }

    /* Out of the page while it is empty: the browser keeps the last place that
       had room for it, and the next message would open there. */
    .failures-panel:empty {
        display: none;
    }

    /* A place above something has an upper edge as well: more messages than it has
       room for go down over what is there, and not out of the window. */
    @position-try --failures-above-uploads {
        top: 0;
        right: calc(max(anchor(--mini-player left, 8px), anchor(--youtube-player left, 8px)) + 10px);
        bottom: calc(anchor(--uploads-panel top, 8px) + 10px);
        align-self: end;
    }

    @position-try --failures-right-of-player {
        left: calc(anchor(--mini-player right, 8px) + 10px);
        right: calc(max(anchor(--youtube-player left, 8px), anchor(--uploads-panel left, 8px)) + 10px);
    }

    @position-try --failures-right-above-others {
        top: 0;
        left: calc(anchor(--mini-player right, 8px) + 10px);
        right: 18px;
        bottom: calc(max(anchor(--youtube-player top, 8px), anchor(--uploads-panel top, 8px)) + 10px);
        align-self: end;
    }

    @position-try --failures-above-all {
        top: 0;
        right: auto;
        bottom: calc(max(anchor(--mini-player top, 8px), anchor(--youtube-player top, 8px), anchor(--uploads-panel top, 8px)) + 10px);
        align-self: end;
    }

    @position-try --failures-below-player {
        top: min(calc(anchor(--mini-player bottom, -10px) + 10px), calc(100% - 18px));
        right: auto;
        bottom: calc(max(anchor(--youtube-player top, 8px), anchor(--uploads-panel top, 8px)) + 10px);
        align-self: end;
    }

    /* A row opens to its height and closes from it. */
    .failures-panel-item {
        display: grid;
        grid-template-rows: 1fr;
    }

    .failures-panel-item > div {
        min-height: 0;
        overflow: hidden;
    }

    .failures-panel-enter-active,
    .failures-panel-leave-active {
        transition: grid-template-rows 0.2s ease, opacity 0.2s ease;
    }

    .failures-panel-enter-from,
    .failures-panel-leave-to {
        grid-template-rows: 0fr;
        opacity: 0;
    }

    .failures-panel-row {
        display: flex;
        align-items: flex-start;
        gap: 10px;
        margin-top: 8px;
        padding: 10px 10px 10px 14px;
        border: 1px solid var(--color-tint-red-line);
        border-radius: 10px;
        background: var(--color-tint-red-bg);
        color: var(--color-text);
        font-size: 14px;
        line-height: 1.4;
    }

    .failures-panel-row > .ti {
        margin-top: 1px;
        color: var(--color-tint-red-fg);
        font-size: 18px;
    }

    .failures-panel-text {
        flex: 1;
        min-width: 0;
        overflow-wrap: anywhere;
    }

    .failures-panel-title,
    .failures-panel-reason {
        display: -webkit-box;
        overflow: hidden;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 3;
    }

    .failures-panel-title {
        font-weight: 600;
    }

    .failures-panel-reason {
        color: var(--color-text-2);
    }

    .failures-panel-row button {
        flex-shrink: 0;
        min-height: 28px;
        font-size: 14px;
    }
`;
