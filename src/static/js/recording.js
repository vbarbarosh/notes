// What the recorders of a note share: the type a recording is written in, the
// file it becomes, and what to say when a device does not open.

// MP4 first: Chrome writes a WebM without its duration, so such a file shows
// no length and cannot be sought. Firefox records no MP4: Ogg for the voice
// alone, WebM for a picture.
const RECORDING_TYPES = {
    audio: ['audio/mp4;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm;codecs=opus'],
    video: ['video/mp4;codecs=avc1.42E01E,opus', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'],
};

const RECORDING_EXTENSIONS = {
    'audio/mp4': 'm4a',
    'audio/ogg': 'ogg',
    'audio/webm': 'webm',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/x-matroska': 'mkv',
};

/**
 * The type to record in: the first of the list this browser writes.
 *
 * @param {string} kind - `audio` or `video`
 * @return {string} empty when the browser records nothing of the kind
 */
function recording_type(kind)
{
    if (!window.MediaRecorder) {
        return '';
    }
    return RECORDING_TYPES[kind].find(v => MediaRecorder.isTypeSupported(v)) || '';
}

/**
 * The recorder's parts as one file: `voice-20261222_094105.m4a`.
 *
 * @param {Blob[]} parts
 * @param {object} options
 * @param {string} options.name - what was recorded: `voice`, `camera`, `screen`
 * @param {string} options.type - the recorder's `mimeType`
 * @param {Date} options.started_at
 * @return {File}
 */
function recording_file(parts, {name, type, started_at})
{
    const mime = type.split(';')[0];
    const stamp = format_date(started_at).replace(/[/:]/g, '').replace(' ', '_');
    return new File(parts, `${name}-${stamp}.${RECORDING_EXTENSIONS[mime] || 'bin'}`, {type: mime});
}

/**
 * What went wrong with a device, and what to do about it.
 *
 * @param {Error} error - what getUserMedia or getDisplayMedia threw
 * @param {string} device - `microphone`, `camera` or `screen`
 * @return {string}
 */
function recording_error_text(error, device)
{
    if (!window.isSecureContext) {
        return `The ${device} opens only on https:// or on localhost.`;
    }
    const message = String(error?.message || error);
    switch (error?.name) {
    case 'NotAllowedError':
        // Chrome tells a closed prompt and a block of the system from its own block.
        if (message.includes('dismissed')) {
            return `The ${device} was not allowed. Try again and choose Allow.`;
        }
        if (message.includes('by system')) {
            return `The system blocks the ${device} for this browser. Allow it in the system's settings, then try again.`;
        }
        return `The ${device} is blocked for this page. Allow it in the browser's address bar, then try again.`;
    case 'NotFoundError':
        return `No ${device} found. Connect one, then try again.`;
    case 'AbortError':
    case 'NotReadableError':
        return `The ${device} is busy in another app. Close it there, then try again.`;
    default:
        return `The ${device} did not open: ${message}`;
    }
}
