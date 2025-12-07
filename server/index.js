const express = require('express');
const http = require('http');
const socketIO = require('socket.io');
const mongoose = require('mongoose');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
require('dotenv').config();

const app = express();
const server = http.createServer(app);
const io = socketIO(server, {
  cors: {
    origin: process.env.CLIENT_URL || "http://localhost:3000",
    credentials: true
  }
});

// Sécurité - Middleware
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      scriptSrc: ["'self'"],
      imgSrc: ["'self'", "data:", "https:"],
    },
  },
}));

app.use(cors({
  origin: process.env.CLIENT_URL || "http://localhost:3000",
  credentials: true
}));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // limite de 100 requêtes
  message: 'Trop de requêtes, veuillez réessayer plus tard.'
});

const messageLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 30, // 30 messages par minute max
  message: 'Trop de messages envoyés.'
});

app.use('/api/', limiter);
app.use('/api/messages', messageLimiter);

// Connexion MongoDB
mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/securechat', {
  useNewUrlParser: true,
  useUnifiedTopology: true,
})
.then(() => console.log('✅ MongoDB connecté'))
.catch(err => console.error('❌ Erreur MongoDB:', err));

// Modèles
const User = require('./models/User');
const Message = require('./models/Message');

// Middleware d'authentification Socket.io
io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth.token;
    if (!token) {
      return next(new Error('Authentication error'));
    }
    
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key');
    const user = await User.findById(decoded.userId).select('-password');
    
    if (!user) {
      return next(new Error('User not found'));
    }
    
    socket.userId = user._id.toString();
    socket.user = user;
    next();
  } catch (err) {
    next(new Error('Authentication error'));
  }
});

// Gestion des connexions Socket.io
const activeUsers = new Map();

io.on('connection', (socket) => {
  console.log('✅ Nouvel utilisateur connecté:', socket.user.username);
  
  // Ajouter l'utilisateur aux utilisateurs actifs
  activeUsers.set(socket.userId, {
    socketId: socket.id,
    username: socket.user.username,
    status: 'online'
  });
  
  // Notifier tous les clients de la connexion
  io.emit('userStatusUpdate', {
    userId: socket.userId,
    status: 'online',
    activeUsers: Array.from(activeUsers.values())
  });
  
  // Rejoindre une room personnelle
  socket.join(socket.userId);
  
  // Charger les messages précédents
  socket.on('loadMessages', async (data) => {
    try {
      const messages = await Message.find()
        .sort({ createdAt: -1 })
        .limit(50)
        .populate('sender', 'username avatar');
      
      socket.emit('previousMessages', messages.reverse());
    } catch (error) {
      socket.emit('error', { message: 'Erreur lors du chargement des messages' });
    }
  });
  
  // Recevoir et diffuser les messages
  socket.on('sendMessage', async (data) => {
    try {
      // Validation et nettoyage du message
      if (!data.content || data.content.trim().length === 0) {
        return socket.emit('error', { message: 'Message vide' });
      }
      
      if (data.content.length > 1000) {
        return socket.emit('error', { message: 'Message trop long (max 1000 caractères)' });
      }
      
      // Nettoyer le contenu HTML/XSS
      const DOMPurify = require('isomorphic-dompurify');
      const cleanContent = DOMPurify.sanitize(data.content, { 
        ALLOWED_TAGS: [],
        ALLOWED_ATTR: [] 
      });
      
      // Créer et sauvegarder le message
      const message = new Message({
        sender: socket.userId,
        content: cleanContent,
        timestamp: new Date(),
        edited: false
      });
      
      await message.save();
      await message.populate('sender', 'username avatar');
      
      // Émettre le message à tous les clients
      io.emit('newMessage', {
        _id: message._id,
        sender: message.sender,
        content: message.content,
        timestamp: message.timestamp,
        edited: message.edited
      });
      
    } catch (error) {
      console.error('Erreur envoi message:', error);
      socket.emit('error', { message: 'Erreur lors de l\'envoi du message' });
    }
  });
  
  // Indicateur de frappe
  socket.on('typing', (data) => {
    socket.broadcast.emit('userTyping', {
      userId: socket.userId,
      username: socket.user.username,
      isTyping: data.isTyping
    });
  });
  
  // Suppression de message (propriétaire seulement)
  socket.on('deleteMessage', async (messageId) => {
    try {
      const message = await Message.findById(messageId);
      
      if (!message) {
        return socket.emit('error', { message: 'Message introuvable' });
      }
      
      if (message.sender.toString() !== socket.userId) {
        return socket.emit('error', { message: 'Non autorisé' });
      }
      
      await message.deleteOne();
      io.emit('messageDeleted', messageId);
      
    } catch (error) {
      socket.emit('error', { message: 'Erreur lors de la suppression' });
    }
  });
  
  // Déconnexion
  socket.on('disconnect', () => {
    console.log('❌ Utilisateur déconnecté:', socket.user.username);
    activeUsers.delete(socket.userId);
    
    io.emit('userStatusUpdate', {
      userId: socket.userId,
      status: 'offline',
      activeUsers: Array.from(activeUsers.values())
    });
  });
});

// Routes API REST

// Inscription
app.post('/api/register', async (req, res) => {
  try {
    const { username, email, password } = req.body;
    
    // Validation
    if (!username || !email || !password) {
      return res.status(400).json({ error: 'Tous les champs sont requis' });
    }
    
    if (password.length < 8) {
      return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 8 caractères' });
    }
    
    // Vérifier si l'utilisateur existe
    const existingUser = await User.findOne({ $or: [{ email }, { username }] });
    if (existingUser) {
      return res.status(400).json({ error: 'Utilisateur déjà existant' });
    }
    
    // Hasher le mot de passe
    const hashedPassword = await bcrypt.hash(password, 10);
    
    // Créer l'utilisateur
    const user = new User({
      username,
      email,
      password: hashedPassword
    });
    
    await user.save();
    
    // Générer le token JWT
    const token = jwt.sign(
      { userId: user._id },
      process.env.JWT_SECRET || 'your-secret-key',
      { expiresIn: '7d' }
    );
    
    res.status(201).json({
      token,
      user: {
        id: user._id,
        username: user.username,
        email: user.email
      }
    });
    
  } catch (error) {
    console.error('Erreur inscription:', error);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Connexion
app.post('/api/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    
    // Validation
    if (!email || !password) {
      return res.status(400).json({ error: 'Email et mot de passe requis' });
    }
    
    // Trouver l'utilisateur
    const user = await User.findOne({ email });
    if (!user) {
      return res.status(401).json({ error: 'Identifiants invalides' });
    }
    
    // Vérifier le mot de passe
    const isValidPassword = await bcrypt.compare(password, user.password);
    if (!isValidPassword) {
      return res.status(401).json({ error: 'Identifiants invalides' });
    }
    
    // Générer le token JWT
    const token = jwt.sign(
      { userId: user._id },
      process.env.JWT_SECRET || 'your-secret-key',
      { expiresIn: '7d' }
    );
    
    res.json({
      token,
      user: {
        id: user._id,
        username: user.username,
        email: user.email
      }
    });
    
  } catch (error) {
    console.error('Erreur connexion:', error);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Servir les fichiers statiques
app.use(express.static('client'));

// Port
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`🚀 Serveur démarré sur le port ${PORT}`);
});