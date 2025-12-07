// Configuration et variables globales
let socket = null;
let currentUser = null;
let typingTimer = null;
let isTyping = false;

// Éléments DOM
const authContainer = document.getElementById('authContainer');
const chatContainer = document.getElementById('chatContainer');
const loginForm = document.getElementById('loginForm');
const registerForm = document.getElementById('registerForm');
const messageForm = document.getElementById('messageForm');
const messagesContainer = document.getElementById('messagesContainer');
const messageInput = document.getElementById('messageInput');
const charCount = document.getElementById('charCount');
const typingIndicator = document.getElementById('typingIndicator');
const usersList = document.getElementById('usersList');
const currentUserDiv = document.getElementById('currentUser');

// Basculer entre connexion et inscription
document.getElementById('showRegister').addEventListener('click', (e) => {
    e.preventDefault();
    loginForm.classList.add('hidden');
    registerForm.classList.remove('hidden');
});

document.getElementById('showLogin').addEventListener('click', (e) => {
    e.preventDefault();
    registerForm.classList.add('hidden');
    loginForm.classList.remove('hidden');
});

// Gestion de l'inscription
registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const username = document.getElementById('registerUsername').value.trim();
    const email = document.getElementById('registerEmail').value.trim();
    const password = document.getElementById('registerPassword').value;
    
    // Validation côté client
    if (username.length < 3) {
        alert('Le nom d\'utilisateur doit contenir au moins 3 caractères');
        return;
    }
    
    if (password.length < 8) {
        alert('Le mot de passe doit contenir au moins 8 caractères');
        return;
    }
    
    try {
        const response = await fetch('/api/register', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ username, email, password })
        });
        
        const data = await response.json();
        
        if (response.ok) {
            localStorage.setItem('token', data.token);
            localStorage.setItem('user', JSON.stringify(data.user));
            connectToChat(data.token, data.user);
        } else {
            alert(data.error || 'Erreur lors de l\'inscription');
        }
    } catch (error) {
        alert('Erreur de connexion au serveur');
        console.error(error);
    }
});

// Gestion de la connexion
loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const email = document.getElementById('loginEmail').value.trim();
    const password = document.getElementById('loginPassword').value;
    
    try {
        const response = await fetch('/api/login', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ email, password })
        });
        
        const data = await response.json();
        
        if (response.ok) {
            localStorage.setItem('token', data.token);
            localStorage.setItem('user', JSON.stringify(data.user));
            connectToChat(data.token, data.user);
        } else {
            alert(data.error || 'Erreur lors de la connexion');
        }
    } catch (error) {
        alert('Erreur de connexion au serveur');
        console.error(error);
    }
});

// Connexion au chat avec Socket.io
function connectToChat(token, user) {
    currentUser = user;
    currentUserDiv.textContent = `👤 ${user.username}`;
    
    // Masquer l'auth et afficher le chat
    authContainer.classList.add('hidden');
    chatContainer.classList.remove('hidden');
    
    // Connexion Socket.io avec authentification
    socket = io({
        auth: {
            token: token
        }
    });
    
    // Gestion des événements Socket.io
    socket.on('connect', () => {
        console.log('✅ Connecté au serveur');
        socket.emit('loadMessages');
    });
    
    socket.on('disconnect', () => {
        console.log('❌ Déconnecté du serveur');
    });
    
    socket.on('connect_error', (error) => {
        if (error.message === 'Authentication error') {
            alert('Erreur d\'authentification. Veuillez vous reconnecter.');
            logout();
        }
    });
    
    // Réception des messages précédents
    socket.on('previousMessages', (messages) => {
        messagesContainer.innerHTML = '';
        messages.forEach(message => {
            displayMessage(message);
        });
        scrollToBottom();
    });
    
    // Réception d'un nouveau message
    socket.on('newMessage', (message) => {
        displayMessage(message);
        scrollToBottom();
        
        // Notification sonore (optionnel)
        if (message.sender._id !== currentUser.id) {
            playNotificationSound();
        }
    });
    
    // Mise à jour des utilisateurs en ligne
    socket.on('userStatusUpdate', (data) => {
        updateUsersList(data.activeUsers);
    });
    
    // Indicateur de frappe
    socket.on('userTyping', (data) => {
        if (data.isTyping) {
            typingIndicator.textContent = `${data.username} est en train d'écrire...`;
        } else {
            typingIndicator.textContent = '';
        }
    });
    
    // Message supprimé
    socket.on('messageDeleted', (messageId) => {
        const messageElement = document.getElementById(`message-${messageId}`);
        if (messageElement) {
            messageElement.style.opacity = '0.5';
            messageElement.querySelector('.message-content').innerHTML = '<em>Message supprimé</em>';
        }
    });
    
    // Gestion des erreurs
    socket.on('error', (error) => {
        alert(error.message);
    });
}

// Afficher un message
function displayMessage(message) {
    const messageDiv = document.createElement('div');
    messageDiv.className = 'message';
    messageDiv.id = `message-${message._id}`;
    
    if (message.sender._id === currentUser.id) {
        messageDiv.classList.add('own');
    }
    
    const time = new Date(message.timestamp).toLocaleTimeString('fr-FR', {
        hour: '2-digit',
        minute: '2-digit'
    });
    
    messageDiv.innerHTML = `
        <div class="message-header">
            <span class="message-author">${escapeHtml(message.sender.username)}</span>
            <span class="message-time">${time}</span>
        </div>
        <div class="message-content">${escapeHtml(message.content)}</div>
    `;
    
    // Ajouter bouton de suppression pour ses propres messages
    if (message.sender._id === currentUser.id) {
        const deleteBtn = document.createElement('button');
        deleteBtn.className = 'delete-btn';
        deleteBtn.textContent = '×';
        deleteBtn.onclick = () => deleteMessage(message._id);
        messageDiv.appendChild(deleteBtn);
    }
    
    messagesContainer.appendChild(messageDiv);
}

// Échapper les caractères HTML
function escapeHtml(text) {
    const map = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#039;'
    };
    return text.replace(/[&<>"']/g, m => map[m]);
}

// Envoi de message
messageForm.addEventListener('submit', (e) => {
    e.preventDefault();
    
    const content = messageInput.value.trim();
    
    if (content.length === 0) return;
    if (content.length > 1000) {
        alert('Message trop long (max 1000 caractères)');
        return;
    }
    
    socket.emit('sendMessage', { content });
    messageInput.value = '';
    charCount.textContent = '0';
    
    // Arrêter l'indicateur de frappe
    clearTimeout(typingTimer);
    if (isTyping) {
        isTyping = false;
        socket.emit('typing', { isTyping: false });
    }
});

// Compteur de caractères et indicateur de frappe
messageInput.addEventListener('input', (e) => {
    charCount.textContent = e.target.value.length;
    
    // Gestion de l'indicateur de frappe
    clearTimeout(typingTimer);
    
    if (!isTyping && e.target.value.length > 0) {
        isTyping = true;
        socket.emit('typing', { isTyping: true });
    }
    
    typingTimer = setTimeout(() => {
        if (isTyping) {
            isTyping = false;
            socket.emit('typing', { isTyping: false });
        }
    }, 1000);
});

// Supprimer un message
function deleteMessage(messageId) {
    if (confirm('Voulez-vous vraiment supprimer ce message?')) {
        socket.emit('deleteMessage', messageId);
    }
}

// Mettre à jour la liste des utilisateurs
function updateUsersList(users) {
    usersList.innerHTML = '';
    users.forEach(user => {
        const li = document.createElement('li');
        li.textContent = user.username;
        usersList.appendChild(li);
    });
}

// Défilement automatique
function scrollToBottom() {
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
}

// Son de notification (optionnel)
function playNotificationSound() {
    // Créer un son simple avec l'API Web Audio
    const audioContext = new (window.AudioContext || window.webkitAudioContext)();
    const oscillator = audioContext.createOscillator();
    const gainNode = audioContext.createGain();
    
    oscillator.connect(gainNode);
    gainNode.connect(audioContext.destination);
    
    oscillator.frequency.value = 800;
    oscillator.type = 'sine';
    
    gainNode.gain.setValueAtTime(0.1, audioContext.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.1);
    
    oscillator.start(audioContext.currentTime);
    oscillator.stop(audioContext.currentTime + 0.1);
}

// Déconnexion
document.getElementById('logoutBtn').addEventListener('click', logout);

function logout() {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    
    if (socket) {
        socket.disconnect();
    }
    
    authContainer.classList.remove('hidden');
    chatContainer.classList.add('hidden');
    
    // Réinitialiser les formulaires
    loginForm.reset();
    registerForm.reset();
}

// Vérifier si l'utilisateur est déjà connecté
window.addEventListener('load', () => {
    const token = localStorage.getItem('token');
    const user = localStorage.getItem('user');
    
    if (token && user) {
        connectToChat(token, JSON.parse(user));
    }
});

// Gestion de la fermeture de la page
window.addEventListener('beforeunload', () => {
    if (socket) {
        socket.disconnect();
    }
});