# Minimal Docker build for PSX Jailbreak Exploit
FROM alpine:latest

WORKDIR /app

# Install Python for serving static files and manifest generation  
RUN apk add --no-cache python3

# Copy source files 
COPY . .

# Generate cache manifest if needed
RUN if [ ! -f "public/cache.manifest" ]; then \
        echo "Generating cache manifest..."; \
        python3 generate_manifest.py; \
    else \
        echo "Manifest already exists."; \
    fi

# Expose port 3000  
EXPOSE 3000

# Serve static files using Python's built-in HTTP server
CMD ["python3", "-m", "http.server", "3000", "--directory", "./public"]