const mime_from_streams = require('./mime_from_streams');

function file_meta_public(meta)
{
    const mime = mime_from_streams(meta?.mime || 'application/octet-stream', meta?.video?.streams || []);
    return {
        mime,
        details: file_details(meta, mime),
    };
}

function file_details(meta, mime)
{
    switch (meta?.type) {
    case 'image':
        return image_details(meta.image);
    case 'audio':
        return audio_details(meta.audio);
    case 'video':
        return mime.startsWith('audio/') ? audio_details(meta.video) : video_details(meta.video);
    default:
        return null;
    }
}

// The size a picture is seen in. A camera that was held upright stores it on its side, with a note how
// to turn it: from 5 on by a quarter. A browser follows the note, but not in a WebP.
function image_details(image = {})
{
    const is_on_side = (image.orientation >= 5) && (image.format !== 'webp');
    return {
        width: number_or_null(is_on_side ? image.height : image.width),
        height: number_or_null(is_on_side ? image.width : image.height),
        pages: number_or_null(image.pages),
    };
}

function audio_details(audio = {})
{
    const stream = (audio.streams || []).find(v => v.codec_type === 'audio') || {};
    const format = audio.format || {};
    return {
        duration_seconds: number_or_null(format.duration ?? stream.duration),
        bit_rate: number_or_null(format.bit_rate ?? stream.bit_rate),
        sample_rate: number_or_null(stream.sample_rate),
        channels: number_or_null(stream.channels),
        channel_layout: stream.channel_layout || null,
        codec_name: stream.codec_name || format.format_name || null,
    };
}

function video_details(video = {})
{
    const video_stream = (video.streams || []).find(v => v.codec_type === 'video') || {};
    const audio_stream = (video.streams || []).find(v => v.codec_type === 'audio') || {};
    const format = video.format || {};
    const is_on_side = (video_stream.side_data_list || []).some(v => Math.abs(v.rotation) % 180 === 90);
    return {
        duration_seconds: number_or_null(format.duration ?? video_stream.duration),
        bit_rate: number_or_null(format.bit_rate ?? video_stream.bit_rate),
        width: number_or_null(is_on_side ? video_stream.height : video_stream.width),
        height: number_or_null(is_on_side ? video_stream.width : video_stream.height),
        frame_rate: frame_rate_number(video_stream.avg_frame_rate || video_stream.r_frame_rate),
        codec_name: video_stream.codec_name || format.format_name || null,
        audio_codec_name: audio_stream.codec_name || null,
    };
}

function number_or_null(value)
{
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

function frame_rate_number(value)
{
    const match = String(value || '').match(/^(\d+)\/(\d+)$/);
    if (!match) {
        return number_or_null(value);
    }
    const denom = Number(match[2]);
    return denom ? Number(match[1])/denom : null;
}

module.exports = file_meta_public;
