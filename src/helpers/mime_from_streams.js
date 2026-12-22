const AUDIO_MIME_BY_VIDEO_MIME = {
    'video/matroska': 'audio/matroska',
    'video/mp4': 'audio/mp4',
    'video/ogg': 'audio/ogg',
    'video/quicktime': 'audio/mp4',
    'video/webm': 'audio/webm',
    'video/x-matroska': 'audio/x-matroska',
};

/**
 * MP4, WebM and the like hold a voice as well as a film, and the first bytes
 * of the file do not tell which: a file with sound and no picture is audio.
 * The cover of a song is stored as a picture stream too, but it is no film.
 *
 * @param {string} mime - by the container, as fs_mime gives it
 * @param {object[]} streams - as ffprobe lists them
 * @return {string}
 */
function mime_from_streams(mime, streams)
{
    const has_sound = streams.some(v => v.codec_type === 'audio');
    const has_picture = streams.some(v => (v.codec_type === 'video') && !v.disposition?.attached_pic);
    if (has_sound && !has_picture) {
        return AUDIO_MIME_BY_VIDEO_MIME[mime] || mime;
    }
    return mime;
}

module.exports = mime_from_streams;
