package com.example.route_checkin;

import static org.junit.jupiter.api.Assertions.*;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.file.Path;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.server.ResponseStatusException;

class MediaControllerTest {
    @TempDir Path directory;

    @Test
    void storesDecodedImageAndNeverUsesSubmittedFilename() throws Exception {
        var output = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(2, 2, BufferedImage.TYPE_INT_RGB), "png", output);
        var controller = new MediaController(directory.toString());
        var result = controller.upload(new MockMultipartFile("file", "../../outside.html", "image/png", output.toByteArray()));
        String name = result.get("url").substring("/media/".length());
        assertTrue(name.matches("[a-f0-9-]{36}\\.png"));
        assertEquals("image/png", controller.image(name).getHeaders().getContentType().toString());
        assertEquals(2, ImageIO.read(directory.resolve(name).toFile()).getWidth());
        assertThrows(ResponseStatusException.class, () -> controller.image("../outside.html"));
    }

    @Test
    void rejectsHtmlDisguisedAsImageAndOversizeUploads() {
        var controller = new MediaController(directory.toString());
        assertThrows(ResponseStatusException.class, () -> controller.upload(
            new MockMultipartFile("file", "fake.png", "image/png", "<script>alert(1)</script>".getBytes())));
        assertThrows(ResponseStatusException.class, () -> controller.upload(
            new MockMultipartFile("file", "large.png", "image/png", new byte[5 * 1024 * 1024 + 1])));
    }
}
