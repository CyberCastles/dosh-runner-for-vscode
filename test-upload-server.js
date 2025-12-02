/* eslint-env node */
import http from 'http';
import fs from 'fs';
import path from 'path';

const PORT = 8080;
const UPLOAD_DIR = './uploads';

// Create upload directory if it doesn't exist
if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const server = http.createServer((req, res) => {
    // Enable CORS
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
        res.writeHead(200);
        res.end();
        return;
    }

    if (req.method === 'PUT') {
        const filePath = path.join(UPLOAD_DIR, req.url);
        const dir = path.dirname(filePath);

        // Create directory if needed
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }

        const writeStream = fs.createWriteStream(filePath);
        req.pipe(writeStream);

        writeStream.on('finish', () => {
            console.log(`Uploaded: ${req.url}`);
            res.writeHead(200);
            res.end('File uploaded successfully');
        });

        writeStream.on('error', (err) => {
            console.error('Upload error:', err);
            res.writeHead(500);
            res.end('Upload failed');
        });
    } else if (req.method === 'GET') {
        const filePath = path.join(UPLOAD_DIR, req.url === '/' ? '/index.html' : req.url);
        
        if (fs.existsSync(filePath)) {
            const content = fs.readFileSync(filePath);
            res.writeHead(200);
            res.end(content);
        } else {
            res.writeHead(404);
            res.end('File not found');
        }
    } else {
        res.writeHead(405);
        res.end('Method not allowed');
    }
});

server.listen(PORT, () => {
    console.log(`Upload server running at http://localhost:${PORT}`);
    console.log(`Files will be saved to: ${path.resolve(UPLOAD_DIR)}`);
});
