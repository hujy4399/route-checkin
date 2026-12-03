package com.example.route_checkin;

import java.awt.image.BufferedImage;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.UUID;
import javax.imageio.ImageIO;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

@RestController
public class MediaController {
    private final Path directory;

    public MediaController(@Value("${app.upload-dir:uploads}") String directory) {
        this.directory = Path.of(directory).toAbsolutePath().normalize();
    }

    @PostMapping("/api/media")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, String> upload(@RequestParam("file") MultipartFile file) throws IOException {
        if (file.isEmpty() || file.getSize() > 5 * 1024 * 1024)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "图片需为1字节到5MB");
        // Inspect dimensions before decoding; never publish user-supplied SVG/HTML or original bytes.
        BufferedImage picture;
        try (var stream = ImageIO.createImageInputStream(file.getInputStream())) {
            var readers = ImageIO.getImageReaders(stream);
            if (!readers.hasNext()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请选择PNG或JPEG图片");
            var reader = readers.next();
            try {
                String format = reader.getFormatName();
                if (!format.equalsIgnoreCase("png") && !format.equalsIgnoreCase("jpeg"))
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请选择PNG或JPEG图片");
                reader.setInput(stream);
                if ((long) reader.getWidth(0) * reader.getHeight(0) > 20_000_000)
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "图片像素不能超过2000万");
                picture = reader.read(0);
            } finally { reader.dispose(); }
        } catch (IOException | IllegalArgumentException ex) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "图片损坏或无法读取，请重新选择PNG/JPEG图片");
        }
        Files.createDirectories(directory);
        String name = UUID.randomUUID() + ".png";
        ImageIO.write(picture, "png", directory.resolve(name).toFile());
        return Map.of("url", "/media/" + name);
    }

    @GetMapping("/media/{name}")
    public ResponseEntity<Resource> image(@PathVariable String name) {
        if (!name.matches("[a-f0-9-]{36}\\.png"))
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        Path file = directory.resolve(name);
        if (!Files.isRegularFile(file)) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        return ResponseEntity.ok().contentType(MediaType.IMAGE_PNG)
            .body(new FileSystemResource(file));
    }
}
