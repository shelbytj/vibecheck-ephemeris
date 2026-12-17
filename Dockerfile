# 1. Start with a base image that already has Node.js installed
FROM node:20-slim

# 2. Install build tools needed to compile the native swisseph C library
RUN apt-get update && apt-get install -y python3 make g++ && rm -rf /var/lib/apt/lists/*

# 3. Move into /app, copy your dependency list, and install packages
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev

# Copy the rest of your service files (like server.js) into /app
COPY . .

# Tell Railway which port your app listens on and start the server
ENV PORT=8080
EXPOSE 8080
CMD ["node", "server.js"]