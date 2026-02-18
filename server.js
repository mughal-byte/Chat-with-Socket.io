const express = require("express");
const app = express();
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");

const server = http.createServer(app);
const io = new Server(server);

// Serve frontend
app.use(express.static(path.join(__dirname, "public")));

let users = {}; // { userId: socketId }

// Socket.IO connection
io.on("connection", (socket) => {
  console.log("User connected: " + socket.id);

  // User login simulation
  socket.on("login", (username) => {
    socket.username = username;
    users[username] = socket.id;
    console.log("Users online:", Object.keys(users));

    // Broadcast new user joined
    io.emit("user_list", Object.keys(users));
  });

  // Send message
  socket.on("send_message", (data) => {
    const { to, message } = data;

    if (to && users[to]) {
      // Private message
      io.to(users[to]).emit("receive_message", {
        from: socket.username,
        message,
        private: true
      });
    } else {
      // Group chat
      io.emit("receive_message", {
        from: socket.username,
        message,
        private: false
      });
    }
  });

  // Disconnect
  socket.on("disconnect", () => {
    if (socket.username) delete users[socket.username];
    io.emit("user_list", Object.keys(users));
    console.log("User disconnected:", socket.id);
  });
});

server.listen(3000, () => {
  console.log("Socket server running on http://localhost:3000");
});
