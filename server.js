const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");
const cors = require("cors");

const app = express();

// CORS setup - IMPORTANT for port 5501
app.use(cors({
  origin: ["http://127.0.0.1:5501", "http://localhost:5501", "http://127.0.0.1:5500", "http://localhost:5500", "https://buildors.com:6001", "https://buildors.com:6000", "https://1135-39-34-172-190.ngrok-free.app", "https://*.ngrok-free.app"],
  methods: ["GET", "POST"],
  credentials: true
}));

app.use(express.static(path.join(__dirname, "public")));

const server = http.createServer(app);

// Socket.IO with proper CORS
const io = new Server(server, {
  cors: {
    origin: ["http://127.0.0.1:5501", "http://localhost:5501", "http://127.0.0.1:5500", "http://localhost:5500", "https://buildors.com:6001", "https://buildors.com:6000", "https://1135-39-34-172-190.ngrok-free.app", "https://*.ngrok-free.app"],
    methods: ["GET", "POST"],
    credentials: true
  },
  transports: ['polling', 'websocket']
});

// ========== DATA STORAGE ==========
let users = {};        // { username: socketId }
let agents = {};        // { agentId: socketId }
let waitingUsers = [];  // Users waiting for agent
let activeChats = {};   // { userId: agentId, agentId: userId }

// ========== SOCKET.IO CONNECTION ==========
io.on("connection", (socket) => {
  console.log("🔌 New connection:", socket.id, "from origin:", socket.handshake.headers.origin);

  // ========== USER LOGIN (from chatbot) ==========
  socket.on("login", (username) => {
    socket.role = "user";
    socket.username = username;
    users[username] = socket.id;
    
    console.log(`🟢 User online: ${username}`);
    io.emit("user_list", Object.keys(users));
    
    socket.emit("login_success", { username: username });
  });

  // ========== AGENT LOGIN (from dashboard) ==========
  socket.on("agent_login", (data) => {
    const { name, agentId } = data;
    socket.role = "agent";
    socket.username = name;
    socket.agentId = agentId || name;
    
    agents[socket.agentId] = socket.id;
    
    console.log(`🟢 Agent online: ${name} (${socket.agentId})`);
    
    // Send waiting users to this agent
    socket.emit("waiting_users", waitingUsers);
    
    // Send current agents list
    io.emit("agents_list", Object.keys(agents));
    
    // Send confirmation to agent
    socket.emit("agent_login_success", {
      message: "Logged in successfully",
      agentId: socket.agentId
    });
  });

  // ========== USER REQUESTS AGENT ==========
  socket.on("request_agent", (data) => {
    const { username, message } = data;
    
    // Add to waiting list if not already
    if (!waitingUsers.includes(username)) {
      waitingUsers.push(username);
    }
    
    console.log(`📞 User requesting agent: ${username}`);
    
    // Notify all available agents
    io.emit("new_agent_request", {
      user: username,
      message: message || "Need help",
      timestamp: new Date().toISOString()
    });
    
    // Send confirmation to user
    socket.emit("agent_request_received", {
      message: "Agent request received. Please wait..."
    });
  });

  // ========== AGENT ACCEPTS CHAT ==========
  socket.on("accept_chat", (data) => {
    const { userId, agentId } = data;
    const userSocketId = users[userId];
    const agentSocketId = agents[agentId];
    
    if (userSocketId && agentSocketId) {
      // Remove from waiting list
      waitingUsers = waitingUsers.filter(u => u !== userId);
      
      // Store active chat (both ways)
      activeChats[userId] = agentId;
      activeChats[agentId] = userId;
      
      console.log(`✅ Chat started: ${userId} ↔ ${agentId}`);
      
      // Notify user
      io.to(userSocketId).emit("agent_connected", {
        agentId: agentId,
        message: `Agent ${agentId} has joined the chat`
      });
      
      // Notify agent
      io.to(agentSocketId).emit("chat_accepted", {
        userId: userId,
        message: `Connected to ${userId}`
      });
      
      // Send welcome message from agent
      setTimeout(() => {
        io.to(userSocketId).emit("receive_message", {
          from: agentId,
          message: "Hello! I'm here to help you. How can I assist?",
          private: true,
          timestamp: new Date().toISOString()
        });
      }, 500);
    }
  });

  // ========== SEND MESSAGE ==========
  socket.on("send_message", (data) => {
    const { to, message, from } = data;
    
    // Determine sender
    const sender = from || socket.username || socket.agentId;
    
    if (to) {
      // Private message (user ↔ agent)
      const recipientSocketId = users[to] || agents[to];
      
      if (recipientSocketId) {
        io.to(recipientSocketId).emit("receive_message", {
          from: sender,
          message: message,
          private: true,
          timestamp: new Date().toISOString()
        });
        
        console.log(`📨 Message from ${sender} to ${to}: ${message.substring(0, 30)}...`);
      } else {
        socket.emit("error_message", {
          message: `User ${to} is not online`
        });
      }
    }
  });

  // ========== TYPING INDICATOR ==========
  socket.on("typing", (data) => {
    const { to } = data || {};
    if (to) {
      const recipientSocketId = users[to] || agents[to];
      if (recipientSocketId) {
        io.to(recipientSocketId).emit("display_typing", socket.username || socket.agentId);
      }
    }
  });

  socket.on("stop_typing", (data) => {
    const { to } = data || {};
    if (to) {
      const recipientSocketId = users[to] || agents[to];
      if (recipientSocketId) {
        io.to(recipientSocketId).emit("hide_typing");
      }
    }
  });

  // ========== AGENT ENDS CHAT ==========
  socket.on("end_chat", (data) => {
    const { userId, agentId } = data;
    
    console.log(`🔚 Ending chat: ${userId} ↔ ${agentId}`);
    
    if (userId) delete activeChats[userId];
    if (agentId) delete activeChats[agentId];
    
    if (userId && users[userId]) {
      io.to(users[userId]).emit("agent_left", {
        message: "Agent has left the chat"
      });
    }
    
    if (agentId && agents[agentId]) {
      io.to(agents[agentId]).emit("chat_ended", {
        userId: userId
      });
    }
  });

  // ========== AGENT RESUMES AI ==========
  socket.on("resume_ai", (data) => {
    const { userId } = data;
    
    console.log(`🔄 Resuming AI for user: ${userId}`);
    
    if (userId && users[userId]) {
      io.to(users[userId]).emit("resume_ai", {
        message: "Agent has resumed AI assistant"
      });
    }
    
    if (userId && activeChats[userId]) {
      const agentId = activeChats[userId];
      delete activeChats[userId];
      delete activeChats[agentId];
    }
  });

  // ========== DISCONNECT ==========
  socket.on("disconnect", () => {
    console.log("❌ Disconnected:", socket.id);
    
    if (socket.role === "agent" && socket.agentId) {
      delete agents[socket.agentId];
      
      for (let userId in activeChats) {
        if (activeChats[userId] === socket.agentId) {
          if (users[userId]) {
            io.to(users[userId]).emit("agent_disconnected", {
              message: "Agent disconnected"
            });
          }
          delete activeChats[userId];
        }
      }
      
      io.emit("agents_list", Object.keys(agents));
      
    } else if (socket.role === "user" && socket.username) {
      delete users[socket.username];
      waitingUsers = waitingUsers.filter(u => u !== socket.username);
      
      if (activeChats[socket.username]) {
        const agentId = activeChats[socket.username];
        if (agents[agentId]) {
          io.to(agents[agentId]).emit("user_disconnected", {
            userId: socket.username
          });
        }
        delete activeChats[socket.username];
        delete activeChats[agentId];
      }
      
      io.emit("user_list", Object.keys(users));
    }
  });
});

// Start server
const PORT = 3000;
server.listen(PORT, "0.0.0.0", () => {
  console.log(`
  🚀 Socket.IO server running!
  📡 http://localhost:${PORT}
  📡 Allow connections from: http://127.0.0.1:5501
  `);
});