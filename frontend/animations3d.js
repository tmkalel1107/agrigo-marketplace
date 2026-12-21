/* ============================================================
   AgriGo 3D Animation Engine
   Particle system, scroll reveals, 3D tilt, counter animation,
   cursor glow, and dynamic interactions.
   ============================================================ */

(function () {
  'use strict';

  // ============================================================
  // 1. PARTICLE SYSTEM — Organic floating particles in hero
  // ============================================================
  function initParticleSystem() {
    const canvas = document.getElementById('particle-canvas');
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    let particles = [];
    let animationId;
    let width, height;

    function resize() {
      const hero = canvas.parentElement;
      width = canvas.width = hero.offsetWidth;
      height = canvas.height = hero.offsetHeight;
    }

    class Particle {
      constructor() {
        this.reset();
      }

      reset() {
        this.x = Math.random() * width;
        this.y = Math.random() * height;
        this.size = Math.random() * 3 + 1;
        this.speedX = (Math.random() - 0.5) * 0.6;
        this.speedY = (Math.random() - 0.5) * 0.6;
        this.opacity = Math.random() * 0.5 + 0.1;
        this.color = Math.random() > 0.5
          ? `rgba(111, 155, 77, ${this.opacity})`
          : `rgba(49, 92, 50, ${this.opacity})`;
        this.life = Math.random() * 200 + 100;
        this.maxLife = this.life;
      }

      update() {
        this.x += this.speedX;
        this.y += this.speedY;
        this.life--;

        // Gentle wave motion
        this.x += Math.sin(this.life * 0.02) * 0.3;
        this.y += Math.cos(this.life * 0.015) * 0.2;

        if (this.life <= 0 || this.x < -10 || this.x > width + 10 || this.y < -10 || this.y > height + 10) {
          this.reset();
        }
      }

      draw() {
        const fadeRatio = this.life / this.maxLife;
        ctx.globalAlpha = fadeRatio * this.opacity;
        ctx.beginPath();
        ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2);
        ctx.fillStyle = this.color;
        ctx.fill();

        // Soft glow
        ctx.beginPath();
        ctx.arc(this.x, this.y, this.size * 3, 0, Math.PI * 2);
        const gradient = ctx.createRadialGradient(this.x, this.y, 0, this.x, this.y, this.size * 3);
        gradient.addColorStop(0, this.color.replace(/[\d.]+\)/, (fadeRatio * 0.15) + ')'));
        gradient.addColorStop(1, 'transparent');
        ctx.fillStyle = gradient;
        ctx.fill();
      }
    }

    // Connect nearby particles with lines
    function drawConnections() {
      for (let i = 0; i < particles.length; i++) {
        for (let j = i + 1; j < particles.length; j++) {
          const dx = particles[i].x - particles[j].x;
          const dy = particles[i].y - particles[j].y;
          const dist = Math.sqrt(dx * dx + dy * dy);

          if (dist < 120) {
            const alpha = (1 - dist / 120) * 0.12;
            ctx.beginPath();
            ctx.moveTo(particles[i].x, particles[i].y);
            ctx.lineTo(particles[j].x, particles[j].y);
            ctx.strokeStyle = `rgba(111, 155, 77, ${alpha})`;
            ctx.lineWidth = 0.5;
            ctx.stroke();
          }
        }
      }
    }

    function animate() {
      ctx.clearRect(0, 0, width, height);
      
      particles.forEach(p => {
        p.update();
        p.draw();
      });

      drawConnections();
      animationId = requestAnimationFrame(animate);
    }

    function init() {
      resize();
      // Scale particle count based on screen width
      const count = Math.min(Math.floor(width / 15), 80);
      particles = Array.from({ length: count }, () => new Particle());
      animate();
    }

    window.addEventListener('resize', () => {
      resize();
    });

    init();
  }

  // ============================================================
  // 2. SCROLL REVEAL — IntersectionObserver for 3D entrance
  // ============================================================
  function initScrollReveal() {
    const revealElements = document.querySelectorAll('.reveal-3d, .reveal-left, .reveal-right, .reveal-scale');

    if (!revealElements.length) return;

    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('revealed');
          observer.unobserve(entry.target);
        }
      });
    }, {
      threshold: 0.15,
      rootMargin: '0px 0px -50px 0px'
    });

    revealElements.forEach(el => observer.observe(el));

    // Also add stagger-reveal to grid children
    const staggerContainers = document.querySelectorAll('.product-grid, .steps-grid, .benefits-grid');
    staggerContainers.forEach(container => {
      const containerObserver = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            const children = entry.target.children;
            Array.from(children).forEach((child, index) => {
              child.style.opacity = '0';
              child.style.transform = 'perspective(800px) rotateX(8deg) translateY(40px) translateZ(-30px)';
              child.style.transition = `all 0.6s cubic-bezier(0.23, 1, 0.32, 1) ${index * 0.12}s`;

              // Trigger after a short delay to allow transition to register
              requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                  child.style.opacity = '1';
                  child.style.transform = 'perspective(800px) rotateX(0) translateY(0) translateZ(0)';
                });
              });
            });
            containerObserver.unobserve(entry.target);
          }
        });
      }, {
        threshold: 0.1,
        rootMargin: '0px 0px -30px 0px'
      });

      containerObserver.observe(container);
    });
  }

  // ============================================================
  // 3. 3D TILT EFFECT — Mouse-tracking perspective tilt on cards
  // ============================================================
  function initTiltEffect() {
    const tiltElements = document.querySelectorAll('.role-card, .hero-img-wrapper');

    tiltElements.forEach(el => {
      el.addEventListener('mousemove', (e) => {
        const rect = el.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        const centerX = rect.width / 2;
        const centerY = rect.height / 2;

        const rotateX = ((y - centerY) / centerY) * -8;
        const rotateY = ((x - centerX) / centerX) * 8;

        el.style.transform = `perspective(800px) rotateX(${rotateX}deg) rotateY(${rotateY}deg) translateZ(10px) scale(1.02)`;
      });

      el.addEventListener('mouseleave', () => {
        el.style.transform = 'perspective(800px) rotateX(0) rotateY(0) translateZ(0) scale(1)';
        el.style.transition = 'transform 0.6s cubic-bezier(0.23, 1, 0.32, 1)';
        
        setTimeout(() => {
          el.style.transition = '';
        }, 600);
      });

      el.addEventListener('mouseenter', () => {
        el.style.transition = 'none';
      });
    });
  }

  // ============================================================
  // 4. CURSOR GLOW — Soft ambient light following cursor
  // ============================================================
  function initCursorGlow() {
    // Skip on touch/mobile
    if ('ontouchstart' in window || window.innerWidth < 768) return;

    const glow = document.createElement('div');
    glow.classList.add('cursor-glow');
    glow.style.opacity = '0';
    document.body.appendChild(glow);

    let mouseX = 0, mouseY = 0;
    let glowX = 0, glowY = 0;

    document.addEventListener('mousemove', (e) => {
      mouseX = e.clientX;
      mouseY = e.clientY;
      glow.style.opacity = '1';
    });

    document.addEventListener('mouseleave', () => {
      glow.style.opacity = '0';
    });

    function animateGlow() {
      // Smooth follow with lerp
      glowX += (mouseX - glowX) * 0.08;
      glowY += (mouseY - glowY) * 0.08;
      glow.style.left = glowX + 'px';
      glow.style.top = glowY + 'px';
      requestAnimationFrame(animateGlow);
    }

    animateGlow();
  }

  // ============================================================
  // 5. ANIMATED COUNTERS — Count up when in view
  // ============================================================
  function initCounterAnimation() {
    const counters = document.querySelectorAll('.float-num');

    const counterObserver = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          const el = entry.target;
          const text = el.textContent.trim();
          
          // Extract number or handle text like "Bulk", "100%"
          const match = text.match(/^(\d+)/);
          if (match) {
            const target = parseInt(match[1]);
            const suffix = text.replace(/^\d+/, '');
            let current = 0;
            const duration = 2000;
            const startTime = performance.now();

            function updateCounter(now) {
              const elapsed = now - startTime;
              const progress = Math.min(elapsed / duration, 1);
              // Ease-out
              const eased = 1 - Math.pow(1 - progress, 3);
              current = Math.round(eased * target);
              el.textContent = current + suffix;

              if (progress < 1) {
                requestAnimationFrame(updateCounter);
              }
            }

            requestAnimationFrame(updateCounter);
          }
          counterObserver.unobserve(el);
        }
      });
    }, { threshold: 0.5 });

    counters.forEach(c => counterObserver.observe(c));
  }

  // ============================================================
  // 6. NAVBAR SCROLL EFFECT — Add class on scroll
  // ============================================================
  function initNavbarScroll() {
    const navbar = document.querySelector('.navbar');
    if (!navbar) return;

    let lastScroll = 0;

    window.addEventListener('scroll', () => {
      const scrollY = window.scrollY;

      if (scrollY > 50) {
        navbar.classList.add('scrolled');
      } else {
        navbar.classList.remove('scrolled');
      }

      lastScroll = scrollY;
    }, { passive: true });
  }

  // ============================================================
  // 7. PARALLAX DEPTH — Subtle depth motion on scroll
  // ============================================================
  function initParallaxDepth() {
    const hero = document.querySelector('.hero');
    const heroImg = document.querySelector('.hero-img-wrapper');
    const heroContent = document.querySelector('.hero-content');
    const floatCards = document.querySelectorAll('.float-card');

    if (!hero) return;

    window.addEventListener('scroll', () => {
      const scrollY = window.scrollY;
      const heroHeight = hero.offsetHeight;

      if (scrollY < heroHeight) {
        const ratio = scrollY / heroHeight;

        if (heroImg) {
          heroImg.style.transform = `perspective(1000px) translateY(${ratio * 30}px) rotateX(${ratio * 3}deg) scale(${1 - ratio * 0.05})`;
        }

        if (heroContent) {
          heroContent.style.transform = `translateY(${ratio * -20}px)`;
          heroContent.style.opacity = 1 - ratio * 0.5;
        }

        floatCards.forEach((card, i) => {
          const speed = 1 + i * 0.3;
          card.style.transform = `translateY(${ratio * 15 * speed}px)`;
        });
      }
    }, { passive: true });
  }

  // ============================================================
  // 8. MAGNETIC BUTTON EFFECT — Buttons pull toward cursor
  // ============================================================
  function initMagneticButtons() {
    if ('ontouchstart' in window) return;

    const buttons = document.querySelectorAll('.btn-primary.btn-lg, .btn-outline.btn-lg');

    buttons.forEach(btn => {
      btn.addEventListener('mousemove', (e) => {
        const rect = btn.getBoundingClientRect();
        const x = e.clientX - rect.left - rect.width / 2;
        const y = e.clientY - rect.top - rect.height / 2;

        btn.style.transform = `translate(${x * 0.2}px, ${y * 0.2}px) scale(1.05)`;
      });

      btn.addEventListener('mouseleave', () => {
        btn.style.transform = '';
        btn.style.transition = 'transform 0.4s cubic-bezier(0.23, 1, 0.32, 1)';
        setTimeout(() => { btn.style.transition = ''; }, 400);
      });
    });
  }

  // ============================================================
  // 9. FLOATING DECORATIVE PARTICLES — Ambient background dots
  // ============================================================
  function initAmbientParticles() {
    const sections = document.querySelectorAll('.roles-section, .grouping-section, .benefits-section');

    sections.forEach(section => {
      section.style.position = 'relative';
      section.style.overflow = 'hidden';

      for (let i = 0; i < 6; i++) {
        const particle = document.createElement('div');
        particle.classList.add('floating-particle');
        const size = Math.random() * 6 + 3;
        particle.style.width = size + 'px';
        particle.style.height = size + 'px';
        particle.style.left = Math.random() * 100 + '%';
        particle.style.bottom = '-20px';
        particle.style.background = Math.random() > 0.5
          ? 'rgba(111, 155, 77, 0.25)'
          : 'rgba(49, 92, 50, 0.2)';
        particle.style.animationDuration = (Math.random() * 10 + 8) + 's';
        particle.style.animationDelay = (Math.random() * 5) + 's';
        section.appendChild(particle);
      }
    });
  }

  // ============================================================
  // 10. PRODUCT CARD 3D TILT (lighter version)
  // ============================================================
  function initProductCardTilt() {
    if ('ontouchstart' in window) return;

    const cards = document.querySelectorAll('.product-card');

    cards.forEach(card => {
      card.addEventListener('mousemove', (e) => {
        const rect = card.getBoundingClientRect();
        const x = (e.clientX - rect.left) / rect.width;
        const y = (e.clientY - rect.top) / rect.height;

        const rotateX = (y - 0.5) * -6;
        const rotateY = (x - 0.5) * 6;

        card.style.transform = `perspective(600px) rotateX(${rotateX}deg) rotateY(${rotateY}deg) translateZ(10px)`;
      });

      card.addEventListener('mouseleave', () => {
        card.style.transform = '';
        card.style.transition = 'transform 0.5s cubic-bezier(0.23, 1, 0.32, 1)';
        setTimeout(() => { card.style.transition = ''; }, 500);
      });

      card.addEventListener('mouseenter', () => {
        card.style.transition = 'none';
      });
    });
  }

  // ============================================================
  // INIT ALL SYSTEMS ON DOM READY
  // ============================================================
  function bootAnimations() {
    initParticleSystem();
    initScrollReveal();
    initTiltEffect();
    initCursorGlow();
    initCounterAnimation();
    initNavbarScroll();
    initParallaxDepth();
    initMagneticButtons();
    initAmbientParticles();
    initProductCardTilt();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootAnimations);
  } else {
    bootAnimations();
  }

})();
