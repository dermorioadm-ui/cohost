/**
 * Textos da página do hóspede, em português, inglês e espanhol.
 *
 * Fica fora do componente porque o hóspede estrangeiro é o caso normal num
 * apartamento de temporada, não a exceção — e um dicionário no meio da tela
 * vira um lugar onde ninguém acha o que precisa traduzir.
 *
 * O idioma escolhido também viaja para o backend: é ele que decide em qual
 * língua o termo é assinado e o e-mail é enviado. Traduzir a tela e mandar o
 * documento em português seria pior que não traduzir — a pessoa assinaria
 * confiante algo que não leu.
 */

export type Idioma = "pt" | "en" | "es";

export const IDIOMAS: Array<{ id: Idioma; iso: string; nome: string }> = [
  { id: "pt", iso: "BR", nome: "Português" },
  { id: "en", iso: "GB", nome: "English" },
  { id: "es", iso: "ES", nome: "Español" },
];

interface Textos {
  welcome: string; how: string;
  register: string; registerDone: string;
  support: string; required: string; requiredDone: string; supportHint: string;
  back: string;
  dates: string; checkin: string; checkout: string; datePick: string;
  guests: string; add: string; guest: string; responsible: string;
  removeGuest: string;
  name: string; email: string; phone: string; phoneSearch: string;
  docTitle: string; cpf: string; foreign: string; foreignHint: string;
  nationality: string; passport: string; nationalityPick: string;
  photo: string; photoHint: string; photoSending: string;
  photoOpen: string; photoRemove: string; photoDone: string;
  face: {
    titulo: string; ajuda: string; abrir: string; disparar: string;
    refazer: string; consentimento: string; negada: string; arquivo: string;
  };
  errFace: string;
  requiredHint: string;
  stepStay: string; stepTerm: string; stepFace: string;
  stepOf: (n: number, total: number) => string;
  next: string; edit: string; reviewCount: (n: number) => string;
  nights: (n: number) => string;
  term: string; termText: string; termFull: string;
  /** Contrato próprio do imóvel: sem resumo fixo, o texto integral é o que vale. */
  termTextImovel: string; termNoTranslation: string; termChanged: string; waAceite: string;
  signTitle: string; signHint: string; signMissing: string;
  submit: string; sending: string;
  placeholder: string; assistant: string; hello: string; helpYou: string;
  done: string;
  okTitle: string; okText: string;
  okDownload: string; okMore: string; okAsk: string;
  leftBtn: string; leftHint: string; leftDone: string; leftError: string;
  /** "Cheguei" e itens quebrados (prazo de 2h contado do Cheguei ou do check-in previsto). */
  arriveBtn: string; arriveHint: string; arriveDone: (hora: string) => string;
  arriveDeadline: (hora: string) => string; arriveError: string;
  itemBtn: string; itemHint: string; itemTitle: string; itemRule: string;
  itemLabel: string; itemPh: string; itemDescLabel: string; itemDescPh: string;
  itemPhotos: string; itemAddPhoto: string; itemRemovePhoto: string; itemPhotosMax: (n: number) => string;
  itemSend: string; itemSending: string; itemMissingItem: string; itemMissingDesc: string;
  itemOk: string; itemOkLate: string; itemAnother: string; itemSent: string;
  arriveEarly: string; termItens: string;
  itemOnTime: string; itemLateTag: string; itemLateWarning: string; itemError: string; itemPhotoError: string;
  errDates: string; errOrder: string; errTerm: string;
  errName: string; errEmail: string; errEmailRepeated: string; errPhone: string;
  errCpf: string; errPassport: string; errNationality: string; errPhoto: string;
  errGeneric: string;
}

export const T: Record<Idioma, Textos> = {
  pt: {
    welcome: "Bem-vindo!", how: "Como podemos ajudar?",
    register: "Cadastro de acesso ao apartamento",
    registerDone: "Cadastro de acesso concluído",
    support: "Perguntar ao anfitrião",
    required: "Obrigatório antes da chegada — libera as instruções de acesso",
    requiredDone: "Toque para incluir mais alguém na estadia",
    supportHint: "Wi-Fi, acesso, regras da casa — 24 horas",
    back: "Voltar",
    dates: "Datas da estadia", checkin: "Entrada", checkout: "Saída",
    datePick: "Escolher",
    guests: "Hóspedes", add: "Adicionar hóspede", guest: "Hóspede",
    removeGuest: "Remover hóspede",
    responsible: "responsável",
    name: "Nome completo", email: "E-mail", phone: "Telefone",
    phoneSearch: "Buscar país",
    docTitle: "Documento",
    cpf: "CPF",
    foreign: "Sou estrangeiro",
    foreignHint: "Sem CPF? Informe nacionalidade e passaporte.",
    nationality: "Nacionalidade", passport: "Número do passaporte",
    nationalityPick: "Escolher país",
    photo: "Foto do documento",
    photoHint: "Tire agora ou escolha uma foto que já esteja no celular.",
    photoSending: "Preparando…",
    photoOpen: "Enviar foto do documento",
    photoRemove: "Trocar",
    photoDone: "Documento enviado",
    face: {
      titulo: "Confirmação facial",
      ajuda: "Enquadre o rosto no oval, sem boné e sem óculos escuros. A foto entra no termo assinado, ao lado do seu documento.",
      abrir: "Abrir a câmera",
      disparar: "Tirar a foto",
      refazer: "Tirar outra",
      consentimento:
        "Sua foto é usada apenas para confirmar que foi você quem assinou este termo, e fica guardada junto do documento assinado. Ela não é usada para nenhuma outra finalidade.",
      negada:
        "Não consegui abrir a câmera. Libere o acesso nas configurações do navegador ou envie a foto pelo botão abaixo.",
      arquivo: "Enviar uma foto",
    },
    errFace: "faça a confirmação facial",
    requiredHint: "Campos com * são obrigatórios",
    stepStay: "Estadia",
    stepTerm: "Termo",
    stepFace: "Rosto",
    stepOf: (n, total) => `Passo ${n} de ${total}`,
    next: "Continuar", edit: "Editar",
    reviewCount: (n) => (n === 1 ? "1 hóspede" : `${n} hóspedes`),
    nights: (n) => (n === 1 ? "1 noite" : `${n} noites`),
    term: "Termo de responsabilidade",
    termText:
      "Declaro que cadastrei <b>todas as pessoas</b> que irão se hospedar, respeitando o limite de ocupação. " +
      "Assumo a responsabilidade pelo imóvel e <b>pelas demais pessoas que cadastrei</b> durante toda a estadia. " +
      "Comprometo-me a <b>não receber pessoas que não estão neste check-in</b> sem autorização do anfitrião. " +
      "Declaro que <b>respeito as regras do condomínio</b>, inclusive horários de silêncio e uso das áreas " +
      "comuns, e que respondo pelas multas aplicadas por descumprimento meu ou dos meus acompanhantes. " +
      "Em caso de dano, <b>autorizo o anfitrião a pedir o ressarcimento pela plataforma da reserva</b> " +
      "(Airbnb, Booking) e a cobrança no meio de pagamento que registrei nela. " +
      "Estou ciente de que <b>o anfitrião não se responsabiliza por objetos esquecidos</b>, que ficam " +
      "guardados por 30 dias, e de que será realizada uma <b>vistoria ao término</b>. " +
      "Concordo que eventual disputa corre no <b>foro da comarca do imóvel</b>.",
    termFull: "Ler o termo completo",
    termTextImovel: "Li o <b>contrato deste imóvel</b> (texto completo abaixo) e aceito todas as cláusulas.",
    waAceite: "Quero receber mensagens sobre esta estadia no meu WhatsApp (opcional). Posso parar quando quiser respondendo PARAR.",
    termChanged: "O contrato mudou enquanto você lia. Leia de novo e assine.",
    termNoTranslation: "Este contrato ainda não tem tradução. Está em português; use o tradutor do seu aparelho se precisar.",
    signTitle: "Assine o termo",
    signHint: "Assine com o dedo. O documento assinado é enviado ao anfitrião.",
    signMissing: "Assine o termo antes de concluir",
    submit: "Cadastrar e liberar acesso", sending: "Cadastrando…",
    placeholder: "Escreva sua dúvida…", assistant: "Assistente do imóvel",
    hello: "Olá", helpYou: "Como posso te ajudar?",
    okTitle: "Cadastro concluído",
    okText:
      "Tudo certo. As instruções de acesso e o termo que você assinou foram enviados " +
      "para o seu e-mail.",
    okDownload: "Baixar meu documento",
    okMore: "Cadastrar mais pessoas",
    okAsk: "Perguntar ao anfitrião",
    leftBtn: "Já saí do apartamento",
    leftHint: "Avisa a equipe de limpeza que o apartamento está livre.",
    leftDone: "Saída registrada. Boa viagem!",
    leftError: "Não consegui registrar a saída. Tente de novo.",
    arriveBtn: "Cheguei",
    arriveHint: "Toque quando entrar no apartamento. Começa a contar o prazo de 2 horas para avisar itens quebrados.",
    arriveDone: (h) => `Chegada registrada às ${h}`,
    arriveDeadline: (h) => `Avise itens quebrados até ${h} (2 horas).`,
    arriveError: "Não consegui registrar a chegada. Tente de novo.",
    arriveEarly: "O botão Cheguei fica disponível a partir do dia do check-in.",
    termItens: " Comunicarei itens quebrados em até <b>2 horas</b> da minha chegada.",
    itemBtn: "Relatar item quebrado",
    itemHint: "Algo já estava quebrado ou com defeito? Mande a descrição e fotos.",
    itemTitle: "Item quebrado ou com defeito",
    itemRule: "Avise em até 2 horas depois do botão Cheguei (ou do horário previsto do check-in). Depois disso o aviso ainda é aceito, mas fica marcado como fora do prazo.",
    itemLabel: "Qual item?", itemPh: "Ex.: cadeira da sala, controle da TV",
    itemDescLabel: "O que aconteceu?", itemDescPh: "Descreva o estado do item",
    itemPhotos: "Fotos (até 5)", itemAddPhoto: "Adicionar foto", itemRemovePhoto: "Remover foto",
    itemPhotosMax: (n) => `Só cabem 5 fotos; ${n} ficaram de fora.`,
    itemSend: "Enviar relato", itemSending: "Enviando…",
    itemMissingItem: "Diga qual item.", itemMissingDesc: "Descreva o que aconteceu.",
    itemOk: "Relato enviado. O anfitrião foi avisado.",
    itemOkLate: "Relato enviado e o anfitrião foi avisado, mas passaram-se mais de 2 horas: ele ficou marcado como fora do prazo.",
    itemAnother: "Relatar outro item", itemSent: "Relatos já enviados",
    itemOnTime: "no prazo", itemLateTag: "fora do prazo",
    itemLateWarning: "O prazo de 2 horas já passou. Você ainda pode enviar; o relato ficará marcado como fora do prazo.",
    itemError: "Não consegui enviar o relato. Tente de novo.",
    itemPhotoError: "Não consegui ler uma das fotos. Tente outra.",
    done: "Cadastro concluído! As instruções de acesso foram enviadas para o seu e-mail.",
    errDates: "Informe as datas da estadia",
    errOrder: "A saída precisa ser depois da entrada",
    errTerm: "É necessário aceitar o termo de responsabilidade",
    errName: "informe o nome completo",
    errEmail: "e-mail inválido",
    errEmailRepeated:
      "este e-mail já é de outro hóspede. Cada pessoa precisa do próprio e-mail para ter acesso ao prédio",
    errPhone: "telefone inválido",
    errCpf: "CPF inválido",
    errPassport: "número de passaporte inválido",
    errNationality: "escolha a nacionalidade",
    errPhoto: "não consegui ler essa imagem",
    errGeneric: "Não consegui concluir o cadastro",
  },

  en: {
    welcome: "Welcome!", how: "How can we help?",
    register: "Apartment access registration",
    registerDone: "Access registration complete",
    support: "Ask the host",
    required: "Required before arrival — unlocks your access instructions",
    requiredDone: "Tap to add someone else to the stay",
    supportHint: "Wi-Fi, access, house rules — 24 hours",
    back: "Back",
    dates: "Stay dates", checkin: "Check-in", checkout: "Check-out",
    datePick: "Select",
    guests: "Guests", add: "Add guest", guest: "Guest",
    removeGuest: "Remove guest",
    responsible: "responsible",
    name: "Full name", email: "Email", phone: "Phone",
    phoneSearch: "Search country",
    docTitle: "ID document",
    cpf: "CPF (Brazilian tax ID)",
    foreign: "I'm not Brazilian",
    foreignHint: "No CPF? Give your nationality and passport number.",
    nationality: "Nationality", passport: "Passport number",
    nationalityPick: "Choose country",
    photo: "Photo of your ID",
    photoHint: "Take one now, or pick a photo already on your phone.",
    photoSending: "Preparing…",
    photoOpen: "Upload photo of your ID",
    photoRemove: "Replace",
    photoDone: "ID uploaded",
    face: {
      titulo: "Face confirmation",
      ajuda: "Fit your face in the oval, no hat and no sunglasses. The photo goes into the signed statement, next to your ID.",
      abrir: "Open the camera",
      disparar: "Take the photo",
      refazer: "Retake",
      consentimento:
        "Your photo is used only to confirm that you were the person who signed this statement, and is stored with the signed document. It is not used for anything else.",
      negada:
        "I couldn't open the camera. Allow access in your browser settings, or send the photo using the button below.",
      arquivo: "Send a photo",
    },
    errFace: "complete the face confirmation",
    requiredHint: "Fields marked * are required",
    stepStay: "Stay",
    stepTerm: "Statement",
    stepFace: "Face",
    stepOf: (n, total) => `Step ${n} of ${total}`,
    next: "Continue", edit: "Edit",
    reviewCount: (n) => (n === 1 ? "1 guest" : `${n} guests`),
    nights: (n) => (n === 1 ? "1 night" : `${n} nights`),
    term: "Statement of responsibility",
    termText:
      "I declare that I have registered <b>every person</b> who will be staying, within the occupancy limit. " +
      "I take responsibility for the property and <b>for the other people I registered</b> for the whole stay. " +
      "I undertake <b>not to let in anyone who is not on this check-in</b> without the host's authorization. " +
      "I declare that I <b>comply with the building rules</b>, including quiet hours and use of common areas, " +
      "and that I am liable for fines applied for breaches by me or by my companions. " +
      "In case of damage, I <b>authorize the host to claim reimbursement through the booking platform</b> " +
      "(Airbnb, Booking) and the charge to the payment method I registered there. " +
      "I understand that the <b>host is not liable for items left behind</b>, which are kept for 30 days, " +
      "and that an <b>inspection will be carried out at the end</b>. " +
      "I agree that any dispute is heard in the <b>courts of the district where the property is</b>.",
    termFull: "Read the full statement",
    termTextImovel: "I have read the <b>contract for this property</b> (full text below) and accept all of its clauses.",
    waAceite: "I want to receive messages about this stay on my WhatsApp (optional). I can stop anytime by replying STOP.",
    termChanged: "The contract changed while you were reading. Please read it again and sign.",
    termNoTranslation: "This contract has no translation yet. It is in Portuguese; use your device translator if needed.",
    signTitle: "Sign the statement",
    signHint: "Sign with your finger. The signed document is sent to the host.",
    signMissing: "Please sign before finishing",
    submit: "Register and unlock access", sending: "Registering…",
    placeholder: "Type your question…", assistant: "Property assistant",
    hello: "Hello", helpYou: "How can I help you?",
    okTitle: "Registration complete",
    okText:
      "All set. Your access instructions and the statement you signed have been sent " +
      "to your email.",
    okDownload: "Download my document",
    okMore: "Register more people",
    okAsk: "Ask the host",
    leftBtn: "I've left the apartment",
    leftHint: "Lets the cleaning team know the apartment is free.",
    leftDone: "Departure recorded. Safe travels!",
    leftError: "Couldn't record your departure. Please try again.",
    arriveBtn: "I have arrived",
    arriveHint: "Tap when you enter the apartment. It starts the 2-hour period to report broken items.",
    arriveDone: (h) => `Arrival recorded at ${h}`,
    arriveDeadline: (h) => `Report broken items by ${h} (2 hours).`,
    arriveError: "Couldn't record your arrival. Please try again.",
    arriveEarly: "The I have arrived button is available from the check-in day.",
    termItens: " I will report broken items within <b>2 hours</b> of my arrival.",
    itemBtn: "Report a broken item",
    itemHint: "Was something already broken or faulty? Send a description and photos.",
    itemTitle: "Broken or faulty item",
    itemRule: "Report within 2 hours of tapping I have arrived (or of the scheduled check-in time). After that the report is still accepted, but marked as late.",
    itemLabel: "Which item?", itemPh: "E.g. living room chair, TV remote",
    itemDescLabel: "What happened?", itemDescPh: "Describe the condition of the item",
    itemPhotos: "Photos (up to 5)", itemAddPhoto: "Add photo", itemRemovePhoto: "Remove photo",
    itemPhotosMax: (n) => `Only 5 photos fit; ${n} were left out.`,
    itemSend: "Send report", itemSending: "Sending…",
    itemMissingItem: "Tell us which item.", itemMissingDesc: "Describe what happened.",
    itemOk: "Report sent. The host has been notified.",
    itemOkLate: "Report sent and the host was notified, but more than 2 hours have passed: it was marked as late.",
    itemAnother: "Report another item", itemSent: "Reports already sent",
    itemOnTime: "on time", itemLateTag: "late",
    itemLateWarning: "The 2-hour period has passed. You can still send it; the report will be marked as late.",
    itemError: "Couldn't send the report. Please try again.",
    itemPhotoError: "Couldn't read one of the photos. Try another.",
    done: "All set! Your access instructions were sent to your email.",
    errDates: "Enter the stay dates",
    errOrder: "Check-out must be after check-in",
    errTerm: "You must accept the statement of responsibility",
    errName: "enter the full name",
    errEmail: "invalid email",
    errEmailRepeated:
      "this email is already used by another guest. Each person needs their own email to access the building",
    errPhone: "invalid phone number",
    errCpf: "invalid CPF",
    errPassport: "invalid passport number",
    errNationality: "choose the nationality",
    errPhoto: "couldn't read that image",
    errGeneric: "Couldn't complete the registration",
  },

  es: {
    welcome: "¡Bienvenido!", how: "¿Cómo podemos ayudar?",
    register: "Registro de acceso al apartamento",
    registerDone: "Registro de acceso completado",
    support: "Preguntar al anfitrión",
    required: "Obligatorio antes de llegar — libera las instrucciones de acceso",
    requiredDone: "Toca para incluir a alguien más en la estancia",
    supportHint: "Wi-Fi, acceso, normas de la casa — 24 horas",
    back: "Volver",
    dates: "Fechas de la estancia", checkin: "Entrada", checkout: "Salida",
    datePick: "Elegir",
    guests: "Huéspedes", add: "Añadir huésped", guest: "Huésped",
    removeGuest: "Quitar huésped",
    responsible: "responsable",
    name: "Nombre completo", email: "Correo electrónico", phone: "Teléfono",
    phoneSearch: "Buscar país",
    docTitle: "Documento",
    cpf: "CPF (documento brasileño)",
    foreign: "No soy brasileño",
    foreignHint: "¿Sin CPF? Indica nacionalidad y número de pasaporte.",
    nationality: "Nacionalidad", passport: "Número de pasaporte",
    nationalityPick: "Elegir país",
    photo: "Foto del documento",
    photoHint: "Hazla ahora o elige una foto que ya tengas en el móvil.",
    photoSending: "Preparando…",
    photoOpen: "Enviar foto del documento",
    photoRemove: "Cambiar",
    photoDone: "Documento enviado",
    face: {
      titulo: "Confirmación facial",
      ajuda: "Encuadra tu cara en el óvalo, sin gorra y sin gafas de sol. La foto entra en el término firmado, junto a tu documento.",
      abrir: "Abrir la cámara",
      disparar: "Hacer la foto",
      refazer: "Repetir",
      consentimento:
        "Tu foto se usa solo para confirmar que fuiste tú quien firmó este término, y se guarda junto al documento firmado. No se usa para ninguna otra finalidad.",
      negada:
        "No pude abrir la cámara. Permite el acceso en los ajustes del navegador o envía la foto con el botón de abajo.",
      arquivo: "Enviar una foto",
    },
    errFace: "haz la confirmación facial",
    requiredHint: "Los campos con * son obligatorios",
    stepStay: "Estancia",
    stepTerm: "Término",
    stepFace: "Rostro",
    stepOf: (n, total) => `Paso ${n} de ${total}`,
    next: "Continuar", edit: "Editar",
    reviewCount: (n) => (n === 1 ? "1 huésped" : `${n} huéspedes`),
    nights: (n) => (n === 1 ? "1 noche" : `${n} noches`),
    term: "Término de responsabilidad",
    termText:
      "Declaro que registré a <b>todas las personas</b> que se hospedarán, respetando el límite de ocupación. " +
      "Asumo la responsabilidad por el inmueble y <b>por las demás personas que registré</b> durante toda la estancia. " +
      "Me comprometo a <b>no recibir a personas que no constan en este check-in</b> sin autorización del anfitrión. " +
      "Declaro que <b>respeto las normas del edificio</b>, incluidos los horarios de silencio y el uso de las " +
      "áreas comunes, y que respondo por las multas aplicadas por incumplimiento mío o de mis acompañantes. " +
      "En caso de daño, <b>autorizo al anfitrión a pedir el resarcimiento por la plataforma de la reserva</b> " +
      "(Airbnb, Booking) y el cobro en el medio de pago que registré en ella. " +
      "Soy consciente de que <b>el anfitrión no se responsabiliza por objetos olvidados</b>, que se guardan " +
      "30 días, y de que se realizará una <b>inspección al término</b>. " +
      "Acepto que cualquier disputa se resuelva en el <b>fuero de la comarca del inmueble</b>.",
    termFull: "Leer el término completo",
    termTextImovel: "He leído el <b>contrato de este inmueble</b> (texto completo abajo) y acepto todas sus cláusulas.",
    waAceite: "Quiero recibir mensajes sobre esta estadía en mi WhatsApp (opcional). Puedo parar cuando quiera respondiendo PARAR.",
    termChanged: "El contrato cambió mientras lo leías. Léelo de nuevo y firma.",
    termNoTranslation: "Este contrato aún no tiene traducción. Está en portugués; use el traductor de su dispositivo si lo necesita.",
    signTitle: "Firma el término",
    signHint: "Firma con el dedo. El documento firmado se envía al anfitrión.",
    signMissing: "Firma antes de finalizar",
    submit: "Registrar y liberar acceso", sending: "Registrando…",
    placeholder: "Escribe tu duda…", assistant: "Asistente del inmueble",
    hello: "Hola", helpYou: "¿Cómo puedo ayudarte?",
    okTitle: "Registro completado",
    okText:
      "Todo listo. Las instrucciones de acceso y el término que firmaste fueron enviados " +
      "a tu correo.",
    okDownload: "Descargar mi documento",
    okMore: "Registrar más personas",
    okAsk: "Preguntar al anfitrión",
    leftBtn: "Ya salí del apartamento",
    leftHint: "Avisa al equipo de limpieza que el apartamento está libre.",
    leftDone: "Salida registrada. ¡Buen viaje!",
    leftError: "No pude registrar la salida. Inténtalo de nuevo.",
    arriveBtn: "Llegué",
    arriveHint: "Toca al entrar al apartamento. Empieza a contar el plazo de 2 horas para avisar de artículos rotos.",
    arriveDone: (h) => `Llegada registrada a las ${h}`,
    arriveDeadline: (h) => `Avisa de artículos rotos hasta las ${h} (2 horas).`,
    arriveError: "No pude registrar la llegada. Inténtalo de nuevo.",
    arriveEarly: "El botón Llegué está disponible a partir del día del check-in.",
    termItens: " Avisaré de artículos rotos dentro de <b>2 horas</b> de mi llegada.",
    itemBtn: "Avisar de un artículo roto",
    itemHint: "¿Algo ya estaba roto o con defecto? Envía la descripción y fotos.",
    itemTitle: "Artículo roto o con defecto",
    itemRule: "Avisa dentro de las 2 horas posteriores al botón Llegué (o de la hora prevista del check-in). Después el aviso se acepta igual, pero queda marcado como fuera de plazo.",
    itemLabel: "¿Qué artículo?", itemPh: "Ej.: silla del salón, mando de la TV",
    itemDescLabel: "¿Qué pasó?", itemDescPh: "Describe el estado del artículo",
    itemPhotos: "Fotos (hasta 5)", itemAddPhoto: "Añadir foto", itemRemovePhoto: "Quitar foto",
    itemPhotosMax: (n) => `Solo caben 5 fotos; ${n} quedaron fuera.`,
    itemSend: "Enviar aviso", itemSending: "Enviando…",
    itemMissingItem: "Indica qué artículo.", itemMissingDesc: "Describe lo que pasó.",
    itemOk: "Aviso enviado. Se notificó al anfitrión.",
    itemOkLate: "Aviso enviado y se notificó al anfitrión, pero pasaron más de 2 horas: quedó marcado como fuera de plazo.",
    itemAnother: "Avisar de otro artículo", itemSent: "Avisos ya enviados",
    itemOnTime: "a tiempo", itemLateTag: "fuera de plazo",
    itemLateWarning: "El plazo de 2 horas ya pasó. Aún puedes enviarlo; el aviso quedará marcado como fuera de plazo.",
    itemError: "No pude enviar el aviso. Inténtalo de nuevo.",
    itemPhotoError: "No pude leer una de las fotos. Prueba con otra.",
    done: "¡Registro completado! Las instrucciones de acceso se enviaron a tu correo.",
    errDates: "Indica las fechas de la estancia",
    errOrder: "La salida debe ser después de la entrada",
    errTerm: "Es necesario aceptar el término de responsabilidad",
    errName: "indica el nombre completo",
    errEmail: "correo inválido",
    errEmailRepeated:
      "este correo ya es de otro huésped. Cada persona necesita su propio correo para acceder al edificio",
    errPhone: "teléfono inválido",
    errCpf: "CPF inválido",
    errPassport: "número de pasaporte inválido",
    errNationality: "elige la nacionalidad",
    errPhoto: "no pude leer esa imagen",
    errGeneric: "No pude completar el registro",
  },
};

/** Idioma inicial: o que a pessoa escolheu antes, ou o do navegador. */
export function idiomaInicial(): Idioma {
  try {
    const salvo = localStorage.getItem("hospedepay.idioma-hospede");
    if (salvo === "pt" || salvo === "en" || salvo === "es") return salvo;
  } catch {
    /* Safari privado bloqueia localStorage. Cai no idioma do navegador. */
  }
  const nav = (navigator.language || "pt").slice(0, 2).toLowerCase();
  return nav === "en" || nav === "es" ? nav : "pt";
}

export function salvarIdioma(id: Idioma): void {
  try {
    localStorage.setItem("hospedepay.idioma-hospede", id);
  } catch {
    /* Sem persistir, a escolha vale para esta visita. */
  }
}

/** Mude junto com o texto `waAceite`: é o que fica gravado como prova do aceite. */
export const WA_ACEITE_VERSAO = "wa-1";
