// The small player of a recording that waits in the composer: it plays the file
// from memory, so a recording is heard before, and also without, its upload.

app.component('recording-player', {
    props: {
        file: {type: File, required: true},
        kind: {type: String, required: true}, // audio | video
        // The measured length: a WebM names none until it was played to its end.
        seconds: {type: Number, required: true},
        // Stands still, e.g. while the next recording runs: it would hear this one.
        quiet: {type: Boolean, default: false},
    },
    template: `
        <div class="recording-player">
            <div v-if="(kind === 'video')" class="recording-player-picture">
                <video
                    v-on:click="click_play"
                    v-on:play="is_playing = true"
                    v-on:pause="is_playing = false"
                    v-on:ended="rewind"
                    v-bind:src="url"
                    ref="media"
                    playsinline
                    preload="auto" />
                <button
                    v-on:click="click_icon_maximize"
                    class="recording-player-maximize"
                    type="button"
                    title="Watch in full screen"
                ><i class="ti ti-maximize" aria-hidden="true" /></button>
            </div>
            <audio
                v-else
                v-on:play="is_playing = true"
                v-on:pause="is_playing = false"
                v-on:ended="rewind"
                v-bind:src="url"
                ref="media"
                preload="auto" />
            <button
                v-on:click="click_play"
                v-bind:title="(is_playing ? 'Pause' : 'Play')"
                class="recording-player-play"
                type="button"
            ><i v-bind:class="['ti', (is_playing ? 'ti-player-pause' : 'ti-player-play')]" aria-hidden="true" /></button>
            <div class="recording-player-main">
                <slot />
                <div class="recording-player-seek-row">
                    <input
                        v-on:input="input_seek"
                        v-bind:max="seconds"
                        v-bind:value="current_time"
                        v-bind:style="{'--progress': pc(progress)}"
                        class="recording-player-seek"
                        type="range"
                        min="0"
                        step="0.01"
                        aria-label="Position in the recording">
                    <span class="recording-player-time">{{ time_label }}</span>
                </div>
            </div>
        </div>
    `,
    data: function () {
        return {
            url: URL.createObjectURL(this.file),
            is_playing: false,
            current_time: 0,
        };
    },
    computed: {
        progress: function () {
            return this.seconds ? Math.min(1, this.current_time/this.seconds) : 0;
        },
        time_label: function () {
            return `${format_audio_duration(this.current_time)} / ${format_audio_duration(this.seconds)}`;
        },
    },
    watch: {
        quiet: function () {
            if (this.quiet) {
                this.$refs.media.pause();
            }
        },
        is_playing: function () {
            this.follow();
        },
    },
    methods: {
        follow: function () {
            cancelAnimationFrame(this.frame);
            if (!this.is_playing) {
                return;
            }
            this.current_time = this.$refs.media.currentTime;
            this.frame = requestAnimationFrame(this.follow);
        },
        rewind: function () {
            this.current_time = 0;
            this.$refs.media.currentTime = 0;
        },
        click_play: function () {
            const media = this.$refs.media;
            if (media.paused) {
                media.play();
            }
            else {
                media.pause();
            }
        },
        click_icon_maximize: function () {
            const media = this.$refs.media;
            // Safari on a phone knows only its own name for it.
            if (media.requestFullscreen) {
                media.requestFullscreen();
            }
            else {
                media.webkitEnterFullscreen();
            }
        },
        input_seek: function (event) {
            this.current_time = Number(event.target.value);
            this.$refs.media.currentTime = this.current_time;
        },
    },
    created: function () {
        this.frame = null;
    },
    unmounted: function () {
        cancelAnimationFrame(this.frame);
        URL.revokeObjectURL(this.url);
    },
});

css`
    .recording-player {
        display: flex;
        align-items: center;
        gap: 10px;
        flex: 1 1 auto;
        min-width: 0;
    }

    .recording-player-picture {
        position: relative;
        flex: none;
        width: 112px;
        height: 72px;
        border-radius: 6px;
        overflow: hidden;
        background: var(--color-stage);
    }

    @media (max-width: 420px) {
        .recording-player-picture {
            width: 84px;
            height: 60px;
        }
    }

    .recording-player-picture video {
        display: block;
        width: 100%;
        height: 100%;
        object-fit: contain;
        cursor: pointer;
    }

    .recording-player-maximize {
        position: absolute;
        right: 4px;
        bottom: 4px;
        display: flex;
        padding: 4px;
        border-radius: 4px;
        background: var(--color-stage);
        color: var(--color-stage-text);
        font-size: 14px;
        line-height: 1;
        opacity: 0.8;
    }

    .recording-player-maximize:hover {
        background: var(--color-stage);
        color: var(--color-on-fill);
        opacity: 1;
    }

    .recording-player-play {
        flex: none;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 34px;
        height: 34px;
        padding: 0;
        border-radius: 50%;
        background: var(--color-accent);
        color: var(--color-on-fill);
        font-size: 17px;
    }

    .recording-player-play:hover {
        background: var(--color-focus);
        color: var(--color-on-fill);
    }

    .recording-player-main {
        flex: 1 1 auto;
        min-width: 0;
    }

    .recording-player-seek-row {
        display: flex;
        align-items: center;
        gap: 10px;
    }

    .recording-player-time {
        flex: none;
        color: var(--color-text-2);
        font-size: 12px;
        font-variant-numeric: tabular-nums;
        font-weight: 600;
    }

    .recording-player-seek {
        flex: 1;
        min-width: 0;
        height: 18px;
        margin: 0;
        padding: 0;
        background: transparent;
        cursor: pointer;
        appearance: none;
        -webkit-appearance: none;
    }

    .recording-player-seek::-webkit-slider-runnable-track {
        height: 4px;
        border-radius: 2px;
        background: linear-gradient(to right,
            var(--color-progress) 0%, var(--color-progress) var(--progress, 0%),
            var(--color-track) var(--progress, 0%), var(--color-track) 100%);
    }

    .recording-player-seek::-moz-range-track {
        height: 4px;
        border-radius: 2px;
        background: linear-gradient(to right,
            var(--color-progress) 0%, var(--color-progress) var(--progress, 0%),
            var(--color-track) var(--progress, 0%), var(--color-track) 100%);
    }

    .recording-player-seek::-webkit-slider-thumb {
        -webkit-appearance: none;
        appearance: none;
        width: 14px;
        height: 14px;
        margin-top: -5px;
        border: 0;
        border-radius: 50%;
        background: var(--color-progress);
    }

    .recording-player-seek::-moz-range-thumb {
        width: 14px;
        height: 14px;
        border: 0;
        border-radius: 50%;
        background: var(--color-progress);
    }
`;
