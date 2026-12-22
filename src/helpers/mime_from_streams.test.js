const assert = require('assert');
const mime_from_streams = require('./mime_from_streams');

describe('mime_from_streams', function () {
    const sound = {codec_type: 'audio', codec_name: 'opus', disposition: {attached_pic: 0}};
    const picture = {codec_type: 'video', codec_name: 'h264', disposition: {attached_pic: 0}};
    const cover = {codec_type: 'video', codec_name: 'mjpeg', disposition: {attached_pic: 1}};

    it('calls a container with sound alone audio', function () {
        assert.equal(mime_from_streams('video/mp4', [sound]), 'audio/mp4');
        assert.equal(mime_from_streams('video/webm', [sound]), 'audio/webm');
        assert.equal(mime_from_streams('video/ogg', [sound]), 'audio/ogg');
        assert.equal(mime_from_streams('video/quicktime', [sound]), 'audio/mp4');
        assert.equal(mime_from_streams('video/x-matroska', [sound]), 'audio/x-matroska');
    });

    it('does not take the cover of a song for a film', function () {
        assert.equal(mime_from_streams('video/mp4', [sound, cover]), 'audio/mp4');
        assert.equal(mime_from_streams('video/mp4', [cover, sound]), 'audio/mp4');
    });

    it('keeps a film with sound, with a cover, or without sound as video', function () {
        assert.equal(mime_from_streams('video/mp4', [picture, sound]), 'video/mp4');
        assert.equal(mime_from_streams('video/mp4', [cover, sound, picture]), 'video/mp4');
        assert.equal(mime_from_streams('video/webm', [picture]), 'video/webm');
    });

    it('reads a stream listed without its disposition as a picture', function () {
        assert.equal(mime_from_streams('video/mp4', [sound, {codec_type: 'video'}]), 'video/mp4');
    });

    it('keeps the type of a file whose streams are unknown', function () {
        assert.equal(mime_from_streams('video/mp4', []), 'video/mp4');
        assert.equal(mime_from_streams('video/mp4', [{codec_type: 'subtitle'}]), 'video/mp4');
    });

    it('keeps a type that names sound already', function () {
        assert.equal(mime_from_streams('audio/mpeg', [sound, cover]), 'audio/mpeg');
    });
});
