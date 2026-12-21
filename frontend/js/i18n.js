/**
 * AgriGo - Internationalization (i18n) Engine
 * Supports seamless bilingual switching: English (en) & Marathi (mr)
 */
(function () {
  const translations = {
    en: {
      lang_switch_label: "मराठी",
      nav_home: "Home",
      nav_products: "Products",
      nav_grouping: "Farmer Pooling",
      nav_how_it_works: "How It Works",
      nav_benefits: "Why AgriGo",
      nav_login: "Login",
      nav_get_started: "Get Started",
      
      hero_badge: "DIRECT FARM MARKETPLACE",
      hero_title: "From Farm<br>to Market,<br><span class=\"highlight\">Directly.</span>",
      hero_desc: "AgriGo connects farmers directly with customers and businesses, creating a transparent, accessible, and high-efficiency agricultural marketplace.",
      hero_btn_join: "Join AgriGo",
      hero_btn_explore: "Explore Products",
      stat_farmers: "Verified Farmers",
      stat_fresh: "Fresh Produce",
      stat_bulk: "Direct Buyers",

      roles_header: "Who are you?",
      roles_subheader: "Choose how you want to use AgriGo to get started.",
      role_farmer_tag: "FARMER",
      role_farmer_title: "Sell your produce directly",
      role_farmer_desc: "List your agricultural products and reach retail customers and commercial buyers without unnecessary middlemen.",
      role_farmer_btn: "Register as Farmer →",
      role_customer_tag: "CUSTOMER",
      role_customer_title: "Buy fresh from farms",
      role_customer_desc: "Discover fresh vegetables, fruits, grains and farm produce directly from verified local growers.",
      role_customer_btn: "Register as Customer →",
      role_company_tag: "COMPANY",
      role_company_title: "Source in bulk",
      role_company_desc: "Find reliable farmers and aggregate agricultural produce to fulfill large procurement and commercial requirements.",
      role_company_btn: "Register as Company →",

      products_header: "Fresh & Quality Produce",
      products_subheader: "From everyday vegetables to bulk agricultural commodities.",
      cat_perishable: "Perishable",
      cat_non_perishable: "Non-Perishable",
      btn_view_product: "View Details →",

      cat_perish_title: "Perishable Produce",
      cat_perish_desc: "Fresh vegetables, fruits, leafy greens, and farm produce requiring temperature-controlled & quick fulfillment.",
      cat_dry_title: "Non-Perishable Commodities",
      cat_dry_desc: "Grains, pulses, oilseeds, spices, and dried products suitable for warehouse storage and bulk transport.",

      grouping_badge: "SMART AGGREGATION",
      grouping_title: "One Requirement.<br>Multiple Farmers.",
      grouping_desc: "Commercial companies often need large quantities that a single farmer cannot supply alone. AgriGo’s aggregation engine combines produce from multiple local farmers to fulfill bulk orders effortlessly.",
      grouping_proc_req: "Company Procurement Request",
      grouping_pool_total: "Pool Total: <strong>5,000 kg</strong>",
      grouping_status: "✓ Requirement Fulfilled",

      how_header: "How AgriGo Works",
      how_subheader: "A streamlined digital workflow built for agricultural trade.",
      step1_title: "Register Account",
      step1_desc: "Sign up as a Farmer, Customer, or Bulk Commercial Buyer with verified credentials.",
      step2_title: "List or Find Produce",
      step2_desc: "Farmers list harvested lots. Buyers post purchase orders or search active marketplace inventory.",
      step3_title: "Connect & Match",
      step3_desc: "Direct negotiations or automated pooling for bulk demand fulfillment.",
      step4_title: "Track & Settle",
      step4_desc: "Transparent logistics tracking with secure, direct payment settlements.",

      why_header: "Why AgriGo?",
      why_subheader: "Designed to deliver value across every tier of the supply chain.",
      b1_title: "Better Market Access",
      b1_desc: "Farmers bypass regional intermediaries and gain direct access to higher-margin retail and bulk buyers nationwide.",
      b2_title: "Fresh Direct Produce",
      b2_desc: "Consumers get farm-fresh produce harvested at peak freshness, delivered with complete farm-level traceability.",
      b3_title: "Easy Bulk Procurement",
      b3_desc: "Companies access unified supply pools, standardized quality grades, and reliable fulfillment schedules.",
      b4_title: "Transparent Transactions",
      b4_desc: "Clear pricing, standardized quality checks, and guaranteed payments built on trust and direct contracts.",

      ticker_1: "Farm Fresh Produce",
      ticker_2: "Direct from Farmers",
      ticker_3: "500+ Verified Growers",
      ticker_4: "Bulk Procurement Made Easy",
      ticker_5: "Multi-Farmer Aggregation",
      ticker_6: "Transparent Pricing",
      ticker_7: "Secure Razorpay Payments",
      ticker_8: "Quality Graded Products",

      footer_tagline: "Empowering agricultural ecosystems by connecting farmers directly with markets through digital innovation.",
      footer_quick_links: "Quick Links",
      footer_reg: "Registration",
      footer_contact: "Contact",
      footer_rights: "© 2026 AgriGo Technologies All rights reserved."
    },
    mr: {
      lang_switch_label: "English",
      nav_home: "मुख्यपृष्ठ",
      nav_products: "शेतमाल",
      nav_grouping: "शेतकरी गट एकत्रीकरण",
      nav_how_it_works: "कसे कार्य करते?",
      nav_benefits: "AgriGo का?",
      nav_login: "लॉगिन",
      nav_get_started: "सुरू करा",

      hero_badge: "थेट शेतमाल बाजारपेठ",
      hero_title: "शेतापासून थेट<br>बाजारापर्यंत,<br><span class=\"highlight\">मध्यस्थांशिवाय.</span>",
      hero_desc: "AgriGo शेतकरी, ग्राहक आणि कंपन्यांना थेट जोडते — पारदर्शक, सुलभ आणि वाजवी भाव देणारी आधुनिक डिजिटल कृषी बाजारपेठ.",
      hero_btn_join: "AgriGo शी जोडा",
      hero_btn_explore: "शेतमाल पहा",
      stat_farmers: "नोंदणीकृत शेतकरी",
      stat_fresh: "ताजा शेतमाल",
      stat_bulk: "थेट खरेदीदार",

      roles_header: "तुम्ही कोण आहात?",
      roles_subheader: "AgriGo चा वापर सुरू करण्यासाठी तुमची भूमिका निवडा.",
      role_farmer_tag: "शेतकरी (FARMER)",
      role_farmer_title: "तुमचा शेतमाल थेट विका",
      role_farmer_desc: "तुमच्या पिकांची नोंद करा आणि मध्यस्थांना न देता थेट ग्राहक व कंपन्यांना योग्य दरात माल विका.",
      role_farmer_btn: "शेतकरी म्हणून नोंदणी करा →",
      role_customer_tag: "ग्राहक (CUSTOMER)",
      role_customer_title: "शेतातून ताजा माल खरेदी करा",
      role_customer_desc: "स्थानिक शेतकऱ्यांकडून थेट ताजी भाजीपाला, फळे आणि धान्य अत्यंत वाजवी दरात मिळवा.",
      role_customer_btn: "ग्राहक म्हणून नोंदणी करा →",
      role_company_tag: "कंपनी / व्यापारी (COMPANY)",
      role_company_title: "घाऊक प्रमाणात खरेदी करा",
      role_company_desc: "मोठ्या व्यापारी खरेदीसाठी स्थानिक शेतकऱ्यांकडून थेट एकत्रित आणि दर्जेदार शेतमाल मिळवा.",
      role_company_btn: "कंपनी म्हणून नोंदणी करा →",

      products_header: "ताजा आणि दर्जेदार शेतमाल",
      products_subheader: "दररोजच्या ताज्या भाजीपाल्यापासून ते मोठ्या घाऊक कृषी मालापर्यंत.",
      cat_perishable: "नाशवंत (ताजा)",
      cat_non_perishable: "अनाशवंत (साठवणूक)",
      btn_view_product: "तपशील पहा →",

      cat_perish_title: "नाशवंत शेतमाल (Perishable)",
      cat_perish_desc: "ताजी भाजीपाला, फळे आणि पालेभाज्या ज्यांना शीतगृहाची व जलद वाहतुकीची गरज असते.",
      cat_dry_title: "अनाशवंत शेतमाल (Non-Perishable)",
      cat_dry_desc: "धान्य, कडधान्ये, गळित धान्ये आणि मसाले जे गोदामात साठवण्यासाठी व घाऊक वाहतुकीसाठी योग्य आहेत.",

      grouping_badge: "स्मार्ट एकत्रीकरण (POOLING)",
      grouping_title: "एक मोठी मागणी.<br>अनेक शेतकरी एकत्र.",
      grouping_desc: "मोठ्या कंपन्यांना शेकडो टन मालाची गरज असते, जी एकटा शेतकरी देऊ शकत नाही. AgriGo चे अल्गोरिदम अनेक शेतकऱ्यांचा माल एकत्र करून घाऊक ऑर्डर सहज पूर्ण करते.",
      grouping_proc_req: "कंपनीची मोठी खरेदी मागणी",
      grouping_pool_total: "एकत्रित माल: <strong>५,००० किलो</strong>",
      grouping_status: "✓ मागणी यशस्वीरीत्या पूर्ण",

      how_header: "AgriGo कसे कार्य करते?",
      how_subheader: "कृषी व्यापारासाठी बनवलेली सोपी, पारदर्शक आणि डिजिटल पद्धत.",
      step1_title: "खाते तयार करा",
      step1_desc: "शेतकरी, ग्राहक किंवा व्यापारी कंपनी म्हणून काही मिनिटांत आपली मोफत नोंदणी करा.",
      step2_title: "शेतमाल नोंदवा किंवा शोधा",
      step2_desc: "शेतकरी आपला माल लिस्ट करतात. खरेदीदार उपलब्ध माल शोधतात किंवा मागणी पोस्ट करतात.",
      step3_title: "जुळणी आणि एकत्रीकरण",
      step3_desc: "थेट सौदा किंवा मोठ्या मागणीसाठी अनेक स्थानिक शेतकऱ्यांचे स्वयंचलित गट तयार होतात.",
      step4_title: "वाहतूक आणि थेट पेमेंट",
      step4_desc: "पारदर्शक वाहतूक ट्रॅकिंग आणि थेट आपल्या बँक खात्यात सुरक्षित पेमेंट जमा.",

      why_header: "AgriGo का निवडावे?",
      why_subheader: "शेतकरी, ग्राहक आणि कंपन्या — सर्वांच्या फायद्यासाठी विकसित.",
      b1_title: "उत्तम बाजारभाव आणि थेट विक्री",
      b1_desc: "शेतकरी दलालांना बायपास करून थेट ग्राहक व कंपन्यांना माल विकून जास्त नफा मिळवतात.",
      b2_title: "१००% ताजा व सुरक्षित माल",
      b2_desc: "ग्राहकांना शेतातून थेट काढणी केलेला ताजा शेतमाल कोणत्याही रासायनिक भेसळीशिवाय मिळतो.",
      b3_title: "सुलभ घाऊक खरेदी (Bulk)",
      b3_desc: "कंपन्यांना प्रमाणित प्रतवारी (A/B/C ग्रेड) आणि वेळेवर माल मिळण्याची पूर्ण खात्री.",
      b4_title: "पारदर्शक आणि सुरक्षित व्यवहार",
      b4_desc: "स्पष्ट भाव, थेट करार आणि वेळेवर बँक खात्यात पैसे जमा होण्याची सुरक्षित हमी.",

      ticker_1: "शेतातून थेट ताजा शेतमाल",
      ticker_2: "कोणत्याही मध्यस्थाशिवाय थेट विक्री",
      ticker_3: "५००+ नोंदणीकृत शेतकरी",
      ticker_4: "सुलभ घाऊक शेतमाल खरेदी",
      ticker_5: "शेतकऱ्यांचे स्मार्ट एकत्रीकरण",
      ticker_6: "पारदर्शक आणि न्याय्य भाव",
      ticker_7: "सुरक्षित Razorpay पेमेंट",
      ticker_8: "प्रमाणित प्रतवारी (Quality Graded)",

      footer_tagline: "डिजिटल नवोपक्रमाद्वारे शेतकऱ्यांना थेट बाजारपेठेशी जोडून कृषी क्षेत्राला सक्षम बनवणे.",
      footer_quick_links: "महत्त्वाच्या लिंक्स",
      footer_reg: "पोर्टल नोंदणी",
      footer_contact: "संपर्क",
      footer_rights: "© २०२६ AgriGo Technologies सर्व हक्क राखीव."
    }
  };

  let currentLang = localStorage.getItem('agrigo_lang') || 'en';

  function applyLanguage(lang) {
    if (!translations[lang]) lang = 'en';
    currentLang = lang;
    localStorage.setItem('agrigo_lang', lang);
    document.documentElement.lang = lang;

    // Update all elements with data-i18n
    const elements = document.querySelectorAll('[data-i18n]');
    elements.forEach(el => {
      const key = el.getAttribute('data-i18n');
      if (translations[lang][key]) {
        if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
          el.placeholder = translations[lang][key];
        } else {
          el.innerHTML = translations[lang][key];
        }
      }
    });

    // Update switcher button label
    const btnLabel = document.getElementById('current-lang-label');
    if (btnLabel && translations[lang].lang_switch_label) {
      btnLabel.textContent = translations[lang].lang_switch_label;
    }
  }

  function toggleLanguage() {
    const nextLang = currentLang === 'en' ? 'mr' : 'en';
    applyLanguage(nextLang);
  }

  // Expose globally
  window.AgriI18n = {
    get current() { return currentLang; },
    apply: applyLanguage,
    toggle: toggleLanguage,
    t(key) {
      return (translations[currentLang] && translations[currentLang][key]) || key;
    }
  };

  document.addEventListener('DOMContentLoaded', () => {
    applyLanguage(currentLang);

    const toggleBtn = document.getElementById('lang-toggle-btn');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', toggleLanguage);
    }
  });
})();

