import type { GuideTranslation } from './AppGuide.types';

export const GUIDE_FR: GuideTranslation = {
  around: {
    title: "Se repérer",
    intro: "Le cadre commun à tous les écrans.",
    items: {
      'Sidebar': {
        name: "Barre latérale",
        text: "La colonne de gauche liste vos espaces de travail, leurs conversations, l’arborescence des tâches et les destinations fixes en bas. La commande en haut la replie en une barre d’icônes ; les mêmes lignes restent, dans le même ordre, avec leur nom dans une infobulle.",
      },
      'New chat': {
        name: "Nouvelle conversation",
        text: "Démarre une conversation vide dans l’espace de travail actuel. Elle apparaît dans la liste sous cet espace dès qu’elle a un message, et son titre vient de votre demande.",
      },
      'Search chats': {
        name: "Rechercher dans les conversations",
        text: "La loupe à côté de la section Espaces de travail ouvre un champ qui filtre la liste des conversations par titre au fur et à mesure. Le × ferme le champ et rétablit la liste ; Échap fait de même.",
      },
      'Workspace name': {
        name: "Nom de l’espace de travail",
        text: "Cliquez sur un espace de travail pour replier ou déplier ses conversations. Le ⋯ voisin permet de renommer l’espace, d’y démarrer une conversation, d’ouvrir les paramètres du projet, de partager ses conversations en Markdown, de connecter un dépôt Git distant, de l’archiver, de lui donner une couleur ou de le retirer de la barre latérale. Le retirer ne supprime jamais le dossier ni ses fichiers.",
      },
      'Chat rows': {
        name: "Lignes de conversation",
        text: "Cliquez sur une ligne pour ouvrir la conversation. Faites un clic droit ou utilisez le ⋯ pour renommer, épingler, archiver ou supprimer la conversation. Une ligne sélectionnée répond aussi à la touche Suppr avec la même confirmation. Les conversations archivées restent accessibles avec Afficher les conversations archivées et peuvent être désarchivées depuis le même menu.",
      },
      'Task tree': {
        name: "Arborescence des tâches",
        text: "Sous Espaces de travail, le Tableau des tâches et chaque tâche planifiée. Le crayon ouvre une tâche pour la modifier, la corbeille la supprime, et une horloge à côté d’un nom signifie que la tâche est désactivée. Un point signifie qu’elle demande votre attention.",
      },
      'Fixed destinations': {
        name: "Destinations fixes",
        text: "Moniteur, Modèles, Workbench, Historique, Paramètres, le profil actuel et Quitter se trouvent en bas de la barre latérale et ne bougent pas pendant que les conversations défilent au-dessus. Chacun ouvre son écran ou, pour Workbench, le panneau de droite ; Historique ouvre les avis déjà disparus. Compétences, Profils et ce guide sont des panneaux dans Paramètres.",
      },
      'Model chip': {
        name: "Pastille du modèle",
        text: "La dernière ligne indique l’état du moteur : le point et la ligne disent si le modèle est prêt, en chargement, occupé ou non chargé, quelle version et quelle carte graphique il utilise et quelle conversation travaille ailleurs. Le sélecteur dans la zone de message nomme le modèle actif ; cliquez ici pour ouvrir Modèles. Le bouton d’éjection à côté de la ligne, Décharger le modèle, libère le modèle chargé de la mémoire.",
      },
      'Command palette': {
        name: "Palette de commandes",
        text: "Ctrl+K (Cmd+K sur Mac) ouvre un champ au-dessus de vos conversations, écrans et actions. Commencez une ligne par > pour ne chercher que des commandes, # pour les conversations ou @ pour les espaces de travail. Entrée exécute la ligne sélectionnée.",
      },
      History: {
        name: "Historique",
        text: "Les avis apparaissent un par un au-dessus de la conversation, sans jamais la masquer ni masquer la zone de message. Quand un avis disparaît, la ligne Historique en bas de la barre latérale ouvre la liste pour que vous puissiez le relire. La ligne apparaît dès qu’un avis est à conserver, et le nombre à côté indique combien sont enregistrés. Effacer l’historique supprime les avis enregistrés et ferme le dialogue.",
      },
      'Focus mode': {
        name: "Mode concentration",
        text: "Ctrl+Maj+F (Cmd+Maj+F) masque la barre latérale, les barres et les mesures pour ne laisser que la conversation et la zone de message. Échap, ou le bouton dans le coin, rétablit le reste.",
      },
      'Keyboard shortcuts': {
        name: "Raccourcis clavier",
        text: "Ctrl+/ (Cmd+/) liste toutes les associations. La même liste se modifie dans Paramètres, sous Raccourcis clavier, pour changer une combinaison qui entre en conflit avec une autre application.",
      },
      'Tour with Nono': {
        name: "Visite avec Nono",
        text: "Rejoue la visite de première utilisation. Nono présente chaque zone de l’application, et vous pouvez l’interrompre à tout moment. Elle s’ouvre aussi depuis Paramètres → Guide de l’application.",
      },
    },
  },
  chat: {
    title: "Chat",
    intro: "La conversation, la zone où vous écrivez et ce que la réponse peut contenir.",
    items: {
      'Message box': {
        name: "Zone de message",
        text: "Tapez votre message ; Entrée l’envoie et Maj+Entrée commence une nouvelle ligne. Ce que fait Entrée pendant qu’une réponse s’écrit se choisit dans Paramètres, sous Pendant qu’une réponse s’écrit.",
      },
      '+ (Add or open)': {
        name: "Ajouter ou ouvrir",
        text: "Un seul menu pour tout ce que vous pouvez joindre à un message : fichiers ou photos, un dossier comme projet de travail, un fichier à ouvrir dans l’aperçu et la liste des commandes slash. Les pièces jointes apparaissent sous forme de pastilles au-dessus de la zone et sont envoyées avec votre prochain message ; le × d’une pastille la retire.",
      },
      'Microphone': {
        name: "Microphone",
        text: "Dicte dans la zone de message (Ctrl+Maj+D). Il s’arrête quand vous cessez de parler ou que vous appuyez à nouveau dessus ; le texte arrive à l’endroit où se trouvait le curseur.",
      },
      'Mode': {
        name: "Mode",
        text: "Construction exécute les outils dont l’assistant a besoin. Plan demande d’abord un plan écrit, que vous approuvez avant toute exécution. Mission donne un accès complet sans demander, et le message lance un objectif qui continue jusqu’à ce qu’il soit atteint. Ignorer les autorisations exécute les outils connectés sans demander à chaque étape — utilisez-le quand vous faites confiance à la tâche et voulez qu’elle se termine sans surveillance.",
      },
      'Coding agent runtime': {
        name: 'Moteur de l’agent de code',
        text: 'Les nouvelles conversations utilisent la boucle de code propre à Nostroma. L’installateur n’inclut pas le Harness de DeepSeek facultatif ; pour l’utiliser, construisez l’installateur avec la surcouche Harness (ou installez le composant séparément), définissez NOSTROMA_AGENT=harness et redémarrez Nostroma. Sans cette variable (ou avec NOSTROMA_AGENT=own) et après redémarrage, les nouvelles conversations reviennent à la boucle propre. Les conversations existantes gardent le moteur enregistré pour elles.',
      },
      'Skills': {
        name: "Compétences",
        text: "Les compétences activées pour un usage automatique. Le nombre à côté du nom indique combien sont actives ; l’ouvrir liste chacune avec son propre interrupteur, pour désactiver une compétence le temps d’un travail sans quitter la conversation.",
      },
      'Reasoning effort': {
        name: "Effort de raisonnement",
        text: "Combien de temps le modèle peut réfléchir avant de répondre, et le budget de cette réflexion. Désactivé, il répond tout de suite ; les efforts plus élevés conviennent au code difficile et aux longs plans. Avec un modèle API, la valeur par défaut du fournisseur est utilisée à la place.",
      },
      'Model picker': {
        name: "Sélecteur de modèle",
        text: "Indique ce qui va répondre : un modèle local (Local) ou un modèle API. C’est l’endroit principal où le modèle actif est nommé ; la pastille de la barre latérale ne garde que l’état du moteur et la version. L’ouvrir liste les modèles disponibles maintenant, un accès à Modèles pour les autres et, tant qu’un modèle local est chargé, Décharger le modèle pour libérer sa mémoire sans supprimer le fichier. Changer en cours de conversation modifie qui répond au message suivant ; les réponses précédentes restent telles quelles. Chaque réponse de l’assistant affiche au-dessus le modèle qui l’a écrite.",
      },
      'Model summary': {
        name: "Résumé du modèle",
        text: "L’encadré en haut d’une conversation vide montre l’état du moteur, le moteur qui sert le modèle et sa fenêtre de contexte ; le sélecteur dans la zone de message est l’endroit où le modèle actif est nommé et changé. Quand rien n’est chargé, il propose Choisir un modèle, qui ouvre la page Modèles.",
      },
      'Nono': {
        name: 'Nono',
        text: 'L’assistant à côté de la zone de message : ses yeux suivent ce que fait le chat, il se tord pendant qu’une réponse arrive et hoche la tête en vert quand la réponse se termine. Cliquez dessus pour le conseil suivant ; faites-le glisser pour le déplacer ; cliquez avec le bouton droit pour le masquer. Le halo et l’ampoule indiquent qu’il a quelque chose à dire. Chaque conseil peut être masqué avec Annuler, et ses réglages sont sous Apparence → Lecture et concentration → Réglages de Nono.',
      },
      'End-of-turn summary': {
        name: 'Résumé de fin de réponse',
        text: "Quand une réponse se termine, une petite carte à la fin de la réponse résume ce qu’elle a fait : les actions, les fichiers touchés, chaque vérification du projet comme réussie ou en échec et les assistants qu’elle a lancés, avec la fin de chacun. Elle reste dans le fil avec la réponse ; les cartes de fichiers et de vérifications ouvrent toujours leurs détails.",
      },
      'While you were away': {
        name: 'Pendant votre absence',
        text: "Quand vous revenez dans un chat après que sa fenêtre a été masquée, Nono dit en une ligne ce que la réponse terminée entre-temps a laissé : fichiers modifiés, vérifications de projet réussies ou en échec, étapes en échec et assistants terminés. Il ne résume jamais le texte de la réponse. Les chats terminés hors de vue sont aussi comptés.",
      },
      'Send and Stop': {
        name: "Envoyer et Arrêter",
        text: "Envoyer n’affiche que son icône ; son nom est dans une infobulle. Il envoie le message et ses pièces jointes. Pendant qu’une réponse s’écrit, le même bouton devient Arrêter : il termine la réponse là où elle en est et garde ce qui est arrivé. Dans une fenêtre étroite, Arrêter n’affiche lui aussi que son icône.",
      },
      'Slash commands': {
        name: "Commandes slash",
        text: "Tapez / dans la zone de message pour ouvrir les commandes comprises par l’application, comme /compact pour résumer une ancienne conversation et /time-skip pour essayer une modification sur une copie. La liste se filtre pendant la saisie ; Entrée exécute celle qui est sélectionnée.",
      },
      'Message actions': {
        name: "Actions sur les messages",
        text: "Survolez un message pour voir ses actions. Copier prend tout le texte. Redemander relance la dernière réponse en la remplaçant. Continuer demande un autre tour à partir de la réponse la plus récente. Citer reporte un message dans votre prochain prompt. Créer une branche à partir d’ici copie la conversation jusqu’à ce point dans une nouvelle conversation, sans toucher à l’originale. Sur votre propre message, Modifier et redemander remet le texte dans la zone et le renvoie.",
      },
      'Tool cards': {
        name: "Cartes d’outils",
        text: "Chaque appel de l’assistant apparaît dans la conversation avec ce qui a été exécuté et ce qui est revenu. En mode Manuel, un appel qui modifie quelque chose attend Approuver ou Refuser ; la carte montre ensuite le résultat au même endroit, pour que la conversation se lise dans l’ordre.",
      },
      'Plan cards': {
        name: "Cartes de plan",
        text: "Une réponse qui propose un plan l’affiche sous forme de carte : les étapes, ce que chacune touche et un bouton pour la lancer. Lancer un plan confie les étapes à la même conversation, l’une après l’autre.",
      },
      'Chat tabs': {
        name: "Onglets de conversation",
        text: "Les conversations ouvertes restent en onglets en haut. Le ⋯ liste tous les onglets ouverts, et le × d’un onglet ferme l’onglet, pas la conversation : celle-ci reste dans la barre latérale.",
      },
      'Workbench toggle': {
        name: "Bouton Workbench",
        text: "Ouvre le panneau de droite. Le badge compte les erreurs rencontrées par la page du panneau, pour qu’un aperçu cassé soit visible sans le surveiller.",
      },
      'Theme switch': {
        name: "Changement de thème",
        text: "Passe du clair au sombre pour toute la fenêtre. L’ensemble des thèmes, dont Matrix, Solarized et E-ink, se trouve dans Paramètres, sous Apparence.",
      },
      'Chat options': {
        name: "Options de la conversation",
        text: "Le ⋯ à droite de la barre ouvre les réglages des réponses, le même tiroir d’échantillonnage que la température du modèle et les réglages associés, et Télécharger le journal de session, qui enregistre toute la conversation dans un fichier texte.",
      },
      'Learn a skill': {
        name: "Apprendre une compétence",
        text: "Transforme cette conversation en compétence enregistrée",
      },
      'Restore files': {
        name: "Restaurer des fichiers",
        text: "Remet en place un fichier modifié par l’assistant, ou ouvre Relire les modifications sur un tour pour garder ou rejeter chaque bloc de son diff",
      },
      'Not copied for undo': {
        name: "Non copié pour l’annulation",
        text: "Une copie d’annulation peut utiliser jusqu’à 64 Mo. Un fichier de plus de 8 Mo est listé dans la copie d’annulation, mais il n’est pas copié : ce fichier ne peut donc pas être annulé.",
      },
      'Some files were not saved.': {
        name: "Certains fichiers n’ont pas été enregistrés.",
        text: "Un point de restauration peut lister un fichier qu’il n’a pas enregistré. La boîte de dialogue nomme les fichiers qui ne peuvent pas être remis ; les autres reviennent quand même. Le point est marqué incomplet.",
      },
      'Jump to latest': {
        name: "Aller au dernier message",
        text: "Quand vous remontez dans une longue réponse, un petit bouton apparaît en bas ; il ramène au message le plus récent. Il signale aussi qu’une réponse s’est terminée pendant que vous lisiez plus haut.",
      },
      'Readings under the box': {
        name: "Mesures sous la zone",
        text: "Une pastille, à ouvrir pour le détail : le remplissage de la fenêtre de contexte, ce que cette conversation a consommé en entrée et en sortie, et où est passé le temps — réflexion, écriture et outils. Quand la fenêtre est presque pleine, elle propose Compacter la conversation. Elle apparaît après la première réponse, quand il y a quelque chose à mesurer.",
      },
      'Subagents': {
        name: "Sous-agents",
        text: "Le bouton à côté des mesures liste les assistants lancés par cette conversation et leur état. L’ouvrir affiche une ligne par assistant ; un assistant en échec ouvre les détails enregistrés par l’hôte.",
      },
      'Helper work in the chat': {
        name: "Travail des assistants dans le chat",
        text: "Chaque assistant lancé dans cette conversation apparaît sur sa propre ligne sous la réponse qui l’a lancé. La ligne fermée montre son nom, son état, ce qu’il fait et ses mesures ; ouverte, elle montre la tâche reçue, ce qu’il a fait, sa branche et comment il s’est terminé. Le bouton Sous-agents à côté des mesures les liste toujours tous au même endroit.",
      },
      'Mission bar at the top': {
        name: 'Barre de mission en haut',
        text: "Tant qu’un objectif ou un plan est en cours, une barre fine reste en haut du chat, au-dessus des messages et hors de la zone de défilement : l’objectif et son état, le plan et sa progression, ainsi que l’étape en cours. Appuyez sur la ligne du plan pour l’ouvrir. Les commandes de l’objectif (Pause, Reprendre, Modifier et Supprimer) s’y déplacent pendant l’exécution ; une fois l’objectif terminé, sa barre revient au-dessus de la zone de saisie.",
      },
      'Project actions': {
        name: "Actions du projet",
        text: "Le bouton à côté des mesures ouvre les actions du projet dans lequel se trouve cette conversation. Audit général demande à l’assistant de vérifier le projet, d’exécuter ses tests, la vérification des types, le linter et la compilation, de corriger les erreurs réelles et d’indiquer ce qu’il a trouvé et modifié ; il ne fait ni commit ni push. Enregistrer les modifications liste les fichiers en attente, montre leurs changements et enregistre ceux que vous choisissez dans un commit avec le message que vous écrivez. Envoyer les modifications envoie les commits enregistrés de la branche actuelle vers origin après votre confirmation. Rien ne s’exécute tant que vous n’appuyez pas sur son bouton.",
      },
      'Vitals': {
        name: "Mesures système",
        text: "Trois pourcentages pour cet ordinateur — charge du processeur, utilisation de la carte graphique et mémoire système. Pendant qu’un modèle tourne, ils viennent du moteur ; quand aucun n’est chargé, les chiffres du processeur et de la mémoire viennent de l’échantillon de l’hôte, et celui de la carte du pilote quand il répond. Une mesure que le pilote ne fournit pas affiche un tiret, pas un zéro. Le chevron replie la ligne en un mot.",
      },
    },
  },
  workbench: {
    title: "Workbench",
    intro: "Le panneau de droite, avec ses outils sur un rail, ouvert depuis la barre latérale ou le bouton de la conversation.",
    items: {
      'Live': {
        name: "En direct",
        text: "La page ou le site que la conversation construit, servi depuis le dossier du projet. Recharger la redessine, et Suivre le projet la garde sur le fichier que vous modifiez.",
      },
      'Run': {
        name: "Exécution",
        text: "L’échantillonnage avec lequel le modèle répond : température, top-p et nombre maximal de jetons de sortie. Enregistrer les écrit dans le moteur et la requête suivante les utilise ; Réinitialiser remet les valeurs recommandées.",
      },
      'Start dev server': {
        name: "Démarrer le serveur de développement",
        text: "Le bouton Démarrer le serveur de développement apparaît quand le package.json du projet a un script dev, et ouvrir le Workbench le démarre tout seul. Il lance ce script, affiche sa sortie sous l’aperçu, attend que l’adresse locale réponde et pointe l’aperçu vers cette adresse. Arrêter le serveur de développement l’arrête ; changer de projet ou fermer le Workbench l’arrête aussi.",
      },
      'Project bar': {
        name: "Barre du projet",
        text: "La ligne au-dessus de l’aperçu : recharge la page, affiche ou masque son code, exporte tout le projet en fichier ZIP et publie le projet sur GitHub. Publier crée le dépôt et envoie le dossier.",
      },
      'Preview size': {
        name: "Taille de l’aperçu",
        text: "Bureau, tablette ou téléphone. La page est mise en page à la largeur de cet appareil et réduite pour tenir dans le panneau, pour que toute la page soit visible.",
      },
      'Terminal': {
        name: "Terminal",
        text: "Un shell qui démarre dans le dossier du projet. Les commandes s’exécutent là, dans l’espace de travail, pas dans le dossier de l’application, pour que les sorties de build et les journaux restent avec le projet.",
      },
      'Browser': {
        name: "Navigateur",
        text: "Un navigateur dans la fenêtre : saisissez une adresse, avancez et reculez, et ouvrez la page à l’extérieur quand elle a besoin d’un navigateur complet. Utile pour vérifier un aperçu local à l’adresse affichée par le projet.",
      },
      'Files': {
        name: "Fichiers",
        text: "L’espace de travail sous forme d’arborescence. Cliquez sur un fichier pour l’apercevoir à côté de la conversation, Actualiser les fichiers pour relire le dossier, et Ajouter un dossier ou Ajouter depuis GitHub pour importer un autre projet. L’arborescence marque aussi les fichiers modifiés par l’assistant.",
      },
      'Resize and close': {
        name: "Redimensionner et fermer",
        text: "Faites glisser le bord gauche du panneau pour l’élargir ; la largeur est mémorisée. La commande de fermeture en haut le range, et le même bouton dans la conversation le ramène.",
      },
    },
  },
  models: {
    title: "Modèles",
    intro: "Ce qui peut répondre, et comment il arrive ici.",
    items: {
      'Otros modelos GGUF': {
        name: "Autres modèles GGUF",
        text: "Le bouton Otros modelos GGUF dans Modèles ouvre d’autres modèles GGUF qui fonctionnent avec leur propre moteur facultatif. Sans projecteur de vision, ils ne traitent que le texte ; choisissez « Vision projector (optional) » avant Télécharger, ou gardez un fichier mmproj à côté d’un modèle local, pour que le modèle lise les images dans le chat et via l’API. La sortie structurée n’est jamais proposée. Sans moteur compatible, la zone affiche « Not available on this computer yet » et ne propose ni Télécharger ni Charger. Recherchez ou collez un dépôt pour voir sa licence et ses fichiers, ou choisissez « Use a local GGUF file… » pour ajouter des fichiers déjà présents. Les fichiers marqués « not verified for text chat » ne sont pas recommandés. Chaque modèle installé propose Charger ou Décharger, Réglages et Supprimer ; les réglages comprennent Contexte, CPU ou GPU et « Engine version » avec « Newest (automatic) », la version précédente conservée et toute version épinglée par le modèle. Choisir ou charger un modèle ne met jamais le moteur à jour. Si le chargement échoue à cause d’une version plus récente du moteur, la version est nommée ; pour revenir sans télécharger, choisissez la version précédente ou appuyez sur « Use newest (clear pin) » quand la version épinglée manque pour le backend choisi. Un modèle générique chargé apparaît dans Monitor avec seulement ses chiffres réels et « — » pour les valeurs manquantes ; les images ne sont proposées dans le chat que lorsque son projecteur de vision est chargé. En haut, Recommended présente des modèles GGUF choisis et vérifiés par Nostroma avec un bouton Télécharger ; la recherche sur Hugging Face reste en dessous. La note de chaque modèle suit la langue de l’interface. Au-dessus de la liste, le sélecteur Étiquette (Toutes les étiquettes, ou une étiquette du modèle : chat, code, small, vision, reasoning) la filtre, et le sélecteur Ordre (Recommandé, D’abord ceux qui tiennent sur ce PC, Les plus petits d’abord) la trie. Quand le rapport matériel est connu, chaque ligne indique aussi Tient en mémoire ou Demande plus de mémoire.",
      },
      'Model family': {
        name: 'Famille de modèles',
        text: 'Le titre en haut de Modèles ouvre la liste des familles de modèles. En choisir une affiche ses versions dans le tableau. Un modèle du flux de mises à jour apparaît après les familles intégrées ; quand le moteur installé ne peut pas l’exécuter, le menu le liste avec la raison simple et ne le propose pas.',
      },
      'Model search': {
        name: 'Recherche de modèles',
        text: 'Le champ de recherche au-dessus du tableau des versions parcourt tous les modèles et versions par nom, famille, taille ou ID exact du modèle. Les listes filtrent par taille, famille et statut (téléchargé, tient sur ce PC ou peut être plus lent) et trient par ordre du catalogue, taille du téléchargement ou nom. Choisissez un résultat pour ouvrir ce modèle et cette version dans le tableau ; Effacer les filtres revient à la liste simple. Le catalogue des modèles n’indique pas de date de création, il n’y a donc pas de filtre par date.',
      },
      'Version table': {
        name: "Tableau des versions",
        text: "Les versions de la famille de modèle choisie sont dans un seul tableau à quatre colonnes : Version, Taille, Mémoire et Adéquation. La Taille est le téléchargement ; la Mémoire est la RAM et la mémoire graphique nécessaires ; l’Adéquation dit Tient ou peut être plus lent, avec la part lue depuis le SSD. Les versions recommandées et téléchargées viennent en premier, Plus de versions ouvre le reste et la ligne sélectionnée est marquée. Sous le nom de la version, chaque ligne indique le modèle de base et son ID exact de modèle. Utiliser votre propre GGUF… sous le tableau choisit plutôt un fichier local. Survolez une version, ou placez le focus dessus au clavier, pour voir une infobulle qui indique à quoi elle est bonne et ses compromis.",
      },
      'Conversation context': {
        name: "Contexte de la conversation",
        text: "Le menu Contexte de la conversation, sous le tableau des versions, règle la quantité de texte que le modèle peut voir d’un coup. La plupart des familles proposent de 8K à 512K et s’ouvrent à 128K. Un modèle avec sa propre limite de contexte ne propose que cette taille : Nostra1-Tiny propose 4K.",
      },
      'Load': {
        name: "Charger",
        text: "Lit le modèle dans la carte graphique et en fait celui qui répond. Le chargement remplace ce qui était chargé ; l’application demande d’abord confirmation quand le modèle est plus gros que la carte et déborderait dans la mémoire système.",
      },
      'Unload': {
        name: "Décharger",
        text: "Libère la carte sans supprimer le fichier. Faites-le quand un autre programme a besoin de la mémoire ; le modèle reste dans la liste et se recharge en quelques secondes.",
      },
      'Too large': {
        name: "Trop volumineux",
        text: "Un modèle qui ne peut pas tenir sur cette carte, même avec sa mémoire de réserve. La ligne propose quand même un chargement pour ne rien cacher, mais elle demande d’abord confirmation et indique le coût, car la réponse sera lente plutôt qu’impossible.",
      },
      'Downloads': {
        name: "Téléchargements",
        text: "Chaque téléchargement indique sa taille et environ combien de temps il prendra sur cette connexion. Un téléchargement peut être mis en pause et repris ; le fichier est vérifié à la fin, et un fichier partiel n’est pas proposé comme modèle.",
      },
      'API models': {
        name: "Modèles API",
        text: "Les fournisseurs ajoutés sous Fournisseur de modèles apparaissent ici comme des modèles avec une marque API. Ils répondent sans rien charger dans la carte et facturent le compte du fournisseur, pas cette machine.",
      },
      'Model folder': {
        name: "Dossier des modèles",
        text: "L’endroit où vivent les fichiers de modèle. Il se déplace dans Paramètres → Stockage ; la liste suit le dossier, donc un disque externe peut contenir les modèles et l’application les voit toujours.",
      },
      'Qwen4 35B A3B': {
        name: "Qwen4 35B A3B",
        text: "Un modèle avec son propre moteur, listé après les autres familles intégrées. Les 22 quantifications d’Unsloth sont proposées, de UD-IQ1_S (21,3 GB) à UD-Q8_K_XL (62,3 GB) ; UD-Q4_K_XL et Q8_0 sont les tailles mesurées. Son installation télécharge son propre moteur pour cet ordinateur depuis le flux signé. Il fonctionne en texte seul, sans couche de brouillon, jusqu’à 128K de contexte.",
      },
    },
  },
  engine: {
    title: "Moteur et réglages",
    intro: "Le programme qui exécute le modèle, et les réglages avec lesquels il démarre.",
    items: {
      'Tune model': {
        name: 'Optimiser le modèle',
        text: 'Mesure les réglages du moteur sur cet ordinateur et garde les plus rapides. Il se trouve dans la page Modèles pour un modèle téléchargé. Un modèle avec son propre moteur pour sa forme de modèle, comme Nostra1-Tiny, n’a aucun réglage à optimiser : Optimiser le modèle le dit, ne mesure rien et ne change rien.',
      },
      'Native engine settings': {
        name: "Réglages du moteur natif",
        text: "Les paramètres compris par le moteur de cette machine, groupés par ce qu’ils affectent (Réponses, GPU et mémoire, Service, Lecture d’images, Outils, Récupération). Les valeurs laissées vides utilisent les valeurs par défaut du moteur, et celles qui diffèrent du jeu recommandé sont comptées en haut. Il se trouve dans la page Modèles, hors du mode expert : Optimiser le modèle donne un jeu rapide, et ce panneau vous permet de modifier les paramètres vous-même.",
      },
      'Parameters, JSON, MCP tools': {
        name: "Paramètres, JSON, outils MCP",
        text: "Trois entrées vers les mêmes réglages : les champs étiquetés, le JSON brut pour les options sans champ, et la liste des programmes locaux et serveurs d’outils HTTP que le moteur peut appeler. Les trois modifient une seule configuration : une modification dans l’un apparaît dans les autres.",
      },
      'Search parameters': {
        name: "Rechercher des paramètres",
        text: "Filtre les champs étiquetés par nom ou par groupe. Cela réduit ce qui est affiché, jamais ce qui est enregistré.",
      },
      'Context size': {
        name: "Taille du contexte",
        text: "La quantité de conversation que le modèle peut garder à la fois. Une fenêtre plus grande accueille des conversations plus longues et prend plus de mémoire ; une plus petite laisse de la mémoire au modèle lui-même. La pastille de contexte de la conversation se rapporte à ce nombre.",
      },
      'GPU layers': {
        name: "Couches GPU",
        text: "La part du modèle qui s’exécute sur la carte graphique. Tout charger est le plus rapide ; moins de couches déplacent une partie du travail vers le processeur et ralentissent, ce qui permet de faire tenir un modèle légèrement trop gros.",
      },
      'Saved settings': {
        name: "Réglages enregistrés",
        text: "Un ensemble nommé de réglages du moteur peut être enregistré et appliqué à nouveau, pour ne pas retaper une configuration rapide pour un type de travail et une configuration prudente pour un autre.",
      },
      'Restart engine': {
        name: "Redémarrer le moteur",
        text: "Arrête et redémarre le moteur avec les réglages actuels. Un modèle qui était chargé est rechargé ensuite ; la conversation n’est pas touchée.",
      },
      'Engine install and update': {
        name: "Installation et mise à jour du moteur",
        text: "Le moteur est installé pour la carte graphique de cette machine, et les mises à jour sont proposées quand une version plus récente existe. Tant qu’aucun moteur n’est installé, l’application utilise un moteur simulé, signalé comme tel partout où il sert.",
      },
    },
  },
  skills: {
    title: "Compétences",
    intro: "Des instructions que l’assistant applique de lui-même quand votre message correspond. Vous les gérez dans Paramètres → Compétences.",
    items: {
      'The list': {
        name: "La liste",
        text: "Une ligne par compétence avec son nom, sa description et l’espace de travail auquel elle est limitée, sous des titres de groupe : Recommandées, Intégrées, Ajoutées et Ce que Nono retient. Une compétence qui n’a jamais tourné indique Inutilisée, le moyen le plus rapide de repérer celles dont les déclencheurs sont trop étroits.",
      },
      'Search skills': {
        name: "Rechercher des compétences",
        text: "Filtre la liste par nom et description pendant la saisie. C’est seulement un filtre : les compétences elles-mêmes ne changent pas quand vous cherchez.",
      },
      'Available in (All workspaces / one)': {
        name: "Disponible dans (Tous les espaces de travail / un seul)",
        text: "Tous les espaces de travail laissent la compétence s’appliquer partout. Un seul espace de travail la limite à ce projet, pour qu’une règle sur ses conventions ne vous suive pas dans un autre projet.",
      },
      'New skill': {
        name: "Nouvelle compétence",
        text: "Écrit une compétence ici : un nom, une description, les mots ou situations qui doivent la déclencher et les instructions elles-mêmes. Les instructions sont ce que le modèle lit quand il l’applique ; elles s’écrivent donc comme des consignes, pas comme un résumé.",
      },
      'About this skill (?)': {
        name: "À propos de cette compétence (?)",
        text: "Explique ce que fait la compétence et quand elle s’exécute, avec ses phrases de déclenchement. Les instructions elles-mêmes sont dans son éditeur.",
      },
      'Add skill': {
        name: "Ajouter une compétence",
        text: "Importe une compétence depuis un dossier ou un fichier de cet ordinateur, pour les compétences écrites ailleurs. Communauté liste les compétences publiées pour Nostroma et installe celle que vous choisissez.",
      },
      'Editing and deleting': {
        name: "Modifier et supprimer",
        text: "Une compétence peut être modifiée à tout moment ; la modification s’applique dès le message suivant. La liste suit le dossier des compétences : une compétence retirée de ce dossier quitte la liste ; l’application n’en garde pas de seconde copie.",
      },
    },
  },
  tasks: {
    title: "Tâches",
    intro: "Un travail qui s’exécute selon un planning, avec ou sans vous.",
    items: {
      'Board and list': {
        name: "Tableau et liste",
        text: "Le tableau regroupe les tâches selon ce qu’elles attendent de vous ; la liste présente les mêmes tâches dans l’ordre du planning. Les deux ouvrent le même éditeur : la vue est une préférence, pas un autre ensemble de tâches.",
      },
      'New task': {
        name: "Nouvelle tâche",
        text: "Une tâche est un prompt, le dossier dans lequel elle travaille et le moment où elle s’exécute. L’écrire revient à écrire un message : dites à quoi ressemble un résultat terminé, car personne ne sera là pour répondre à une question.",
      },
      'Schedule': {
        name: "Planification",
        text: "La fréquence d’exécution — une fois, toutes les heures, tous les jours ou certains jours. Le résumé à côté du champ indique la prochaine exécution en mots simples, pour qu’un mauvais fuseau horaire ou un « toutes les minutes » accidentel se voie avant l’enregistrement.",
      },
      'Run now': {
        name: "Lancer maintenant",
        text: "Exécute la tâche une fois, tout de suite, sans changer son planning. Utile pour vérifier une nouvelle tâche avant de la laisser tourner seule.",
      },
      'Enable, edit, delete': {
        name: "Activer, modifier, supprimer",
        text: "Une horloge à côté de la tâche signifie qu’elle est désactivée : elle reste dans la liste mais ne s’exécutera pas. Le crayon l’ouvre pour la modifier, et la corbeille la supprime après confirmation. Une tâche en cours doit être arrêtée avant de pouvoir être modifiée ou supprimée.",
      },
      'Where results go': {
        name: "Où vont les résultats",
        text: "Chaque exécution garde son propre résultat : la réponse, les fichiers modifiés et toute erreur. Ouvrez le résultat depuis la tâche, ou continuez-le dans une nouvelle conversation pour que l’assistant garde le même contexte.",
      },
    },
  },
  monitor: {
    title: "Moniteur",
    intro: "Ce que fait la machine pendant qu’elle répond.",
    items: {
      'Now': {
        name: "Maintenant",
        text: "La bande du haut indique ce que fait le moteur en ce moment : sa phase, le modèle chargé et la carte sur laquelle il tourne, et les trois chiffres qui bougent le plus vite. La barre en dessous montre la part de la réponse déjà écrite. Quand rien ne tourne, elle indique qu’il attend une requête. Chaque panneau a son nom écrit à la verticale dans la marge de gauche.",
      },
      'Speed': {
        name: "Vitesse",
        text: "La vitesse de génération et celle d’entrée sont les deux grands chiffres. Le graphique à côté garde la dernière minute des deux, et le survoler lit la valeur à cet instant. Premier jeton, cache réutilisé et nombre de requêtes se trouvent sous le graphique, avec la source des chiffres à côté du titre.",
      },
      'System health': {
        name: "Santé du système",
        text: "Utilisation de la carte graphique, mémoire, température, puissance, contexte et cache dans un seul panneau. Chaque ligne a une barre et un repère pour la limite de la carte, pour qu’une mesure proche de la limite se voie avant de devenir un problème. Une valeur que la carte ne peut pas fournir affiche Indisponible, pas zéro. Détails ouvre les panneaux du modèle, du cache et MCP. Deux graphiques en ligne sous les lignes gardent la dernière minute de charge et de température de la carte graphique.",
      },
      'Expert routing': {
        name: 'Routage des experts',
        text: 'Un schéma de l’origine des experts routés des dernières requêtes : mémoire graphique, liaison PCIe ou processeur et mémoire système. Les trois barres montrent la dernière requête et bougent pendant que le modèle lit ou écrit ; les petites barres gardent une colonne par requête terminée, la plus récente à droite. Les chiffres viennent du moteur lorsqu’il indique d’où chaque recherche a été servie.',
      },
      'Recent requests': {
        name: "Requêtes récentes",
        text: "Chaque requête est une ligne : heure, état, jetons de sortie et vitesse. Choisissez une ligne pour l’ouvrir : jetons d’entrée et de sortie, jetons réutilisés, source des chiffres et, en cas d’échec, l’erreur. Tout et Erreurs filtrent la liste, et Tout afficher ajoute le reste.",
      },
      'This computer': {
        name: "Cet ordinateur",
        text: "La bande sous les requêtes indique l’utilisation du processeur, la mémoire système, les lectures disque et l’énergie consommée depuis le démarrage de l’application. Chacune vient de la même lecture que celle du panneau de santé.",
      },
      'Cost': {
        name: "Coût",
        text: "Quand un prix de l’électricité est défini dans Paramètres, Détails sous Modèle ajoute ce que la carte graphique a coûté depuis le démarrage de l’application. Laissez le prix vide et le coût reste masqué.",
      },
      'Screenshot': {
        name: "Capture d’écran",
        text: "L’appareil photo en haut à droite enregistre l’écran en image, avec le modèle, l’heure et les mêmes tableaux et chiffres.",
      },
    },
  },
  settings: {
    title: "Paramètres",
    intro: "Chaque panneau et ce que ses champs décident. Paramètres s’ouvre en pleine page depuis la barre latérale, avec un index à gauche.",
    items: {
      'Appearance: Reset': {
        name: 'Apparence : Réinitialiser',
      },
      GitHub: {
        name: 'GitHub',
      },
      'Appearance → General: Language': {
        name: "Apparence → Général : Langue",
        text: "La langue de l’interface et des formulations de l’assistant. Elle s’applique immédiatement ; une langue dont le catalogue n’est pas encore chargé affiche l’anglais jusqu’à son arrivée.",
      },
      'Appearance → General: While an answer is being written': {
        name: "Apparence → Général : Pendant qu’une réponse s’écrit",
        text: "Ce que fait Entrée quand vous envoyez pendant qu’une réponse s’écrit encore. Attendre laisse votre texte dans la zone ; Envoyer après la réponse le met en file ; Interrompre arrête la réponse et envoie la vôtre tout de suite.",
      },
      'Appearance → General: Sound when work finishes': {
        name: "Apparence → Général : Son à la fin du travail",
        text: "Un son court quand une longue réponse ou une tâche se termine, pour ne pas devoir surveiller un travail lent. Une réponse rapide pendant que vous regardez la fenêtre reste silencieuse ; les travaux longs et ceux terminés en arrière-plan sonnent.",
      },
      'Appearance → General: Retro sounds': {
        name: 'Apparence → Général : Sons rétro',
        text: 'De courts sons rétro pour les clics, les menus, les actions et les expressions de Nono. Désactivés jusqu’à ce que vous les activiez.',
      },
      'Appearance → General: Notify me when Nostroma needs an answer': {
        name: "Apparence → Général : Me prévenir quand Nostroma a besoin d’une réponse",
        text: "Une notification de bureau quand l’assistant attend une approbation et que Nostroma est en arrière-plan. C’est ce qui rend le mode Manuel utilisable pendant que vous travaillez ailleurs.",
      },
      'Appearance → General: Minimise to tray': {
        name: "Apparence → Général : Réduire dans la zone de notification",
        text: "Fermer la fenêtre garde Nostroma actif, près de l’horloge. Quitter dans le menu de l’icône l’arrête. Le réglage prend effet au prochain démarrage de l’application.",
      },
      'Appearance → General: App port': {
        name: "Apparence → Général : Port de l’application",
        text: "Le port utilisé par la fenêtre et l’adresse locale. Laissez-le vide pour que l’application en choisisse un libre (47831 s’il est libre). Il prend effet au prochain démarrage, et le changer ne déplace pas vos données.",
      },
      'Appearance → General: Electricity price': {
        name: "Apparence → Général : Prix de l’électricité",
        text: "Le prix d’un kilowattheure, utilisé pour afficher ce qu’a coûté une réponse. Laissez-le vide pour masquer le coût partout.",
      },
      'Appearance → General: Keyboard shortcuts': {
        name: "Apparence → Général : Raccourcis clavier",
        text: "Ouvre l’éditeur d’associations. Chaque action peut recevoir une autre combinaison, et une association qui entre en conflit avec une existante est signalée au lieu de gagner silencieusement.",
      },
      'Appearance → General: Start dev server automatically': {
        name: "Apparence → Général : Démarrer le serveur de développement automatiquement",
        text: "Quand le Workbench s’ouvre sur un projet avec un script dev, son serveur démarre tout seul. Activé par défaut ; désactivez-le ici pour ne le démarrer qu’avec le bouton Démarrer le serveur de développement.",
      },
      'Appearance → Reading & focus: Font, Reading size, Spacing': {
        name: "Apparence → Lecture et concentration : Police, Taille de lecture, Espacement",
        text: "La police, la taille du texte de la conversation et l’air entre les lignes. Ces réglages ne changent que la conversation ; l’interface garde sa propre taille.",
      },
      'Appearance → Reading & focus: Interface size': {
        name: "Apparence → Lecture et concentration : Taille de l’interface",
        text: "Met à l’échelle tous les contrôles, menus et libellés. À utiliser sur un grand écran ou quand la fenêtre est loin ; la taille de lecture reste séparée pour qu’agrandir l’une n’agrandisse pas tout.",
      },
      'Appearance → Reading & focus: Appearance': {
        name: "Apparence → Lecture et concentration : Apparence",
        text: "Le thème. Système suit l’ordinateur ; les thèmes nommés (Clair, Sombre, Matrix, Solarized, Norton Commander, E-ink) le définissent pour Nostroma seul.",
      },
      'Appearance → Reading & focus: Background': {
        name: "Apparence → Lecture et concentration : Arrière-plan",
        text: "Le fond derrière la conversation : celui de l’application, une image du dossier des fonds d’écran, ou une que vous choisissez. Une image est copiée dans le dossier de l’application, pour que déplacer l’originale ne la casse pas.",
      },
      'Appearance → Reading & focus: Motion, Transparency': {
        name: "Apparence → Lecture et concentration : Animations, Transparence",
        text: "Le degré d’animation de l’interface, et si les surfaces sont opaques ou laissent voir le fond. Réduire les animations calme aussi les transitions de la zone de saisie.",
      },
      'Appearance → Reading & focus: CRT effect': {
        name: 'Apparence → Lecture et concentration : Effet CRT',
        text: 'Des lignes de balayage et un léger vignettage sur toute la fenêtre, dans tous les thèmes. Activé par défaut.',
      },
      'Appearance → Reading & focus: Focus reading, Show Nono, Quiet Nono': {
        name: "Apparence → Lecture et concentration : Lecture ciblée, Afficher Nono, Nono au repos",
        text: "La lecture ciblée est ce que le mode concentration laisse à l’écran. Afficher Nono masque ou montre le petit compagnon de l’assistant. Nono au repos le tient immobile : sans clignements, sans regards autour et sans respiration pendant qu’une réponse arrive. Il ne fait pas taire les conseils ; utilisez Silence pendant une heure, Heures calmes ou Masquer ce conseil.",
      },
      'Appearance → Reading & focus: Nono settings': {
        name: "Apparence → Lecture et concentration : Réglages de Nono",
        text: "Ouvre une boîte de dialogue défilante avec les contrôles de Nono, toutes les expressions qu’il peut faire et tous les conseils qu’il a montrés. Les contrôles ci-dessous sont dans la boîte de dialogue.",
      },
      'Appearance → Reading & focus: Nono: Put Nono back': {
        name: "Apparence → Lecture et concentration : Nono : Remettre Nono en place",
        text: "Remet Nono au bord de la conversation après qu’il a été déplacé ailleurs.",
      },
      'Appearance → Reading & focus: Nono: Silence for an hour': {
        name: "Apparence → Lecture et concentration : Nono : Silence pendant une heure",
        text: "Empêche Nono de dire des conseils et des commentaires pendant une heure et garde son visage visible. Pendant le silence, le bouton affiche Réactiver Nono et l’heure de son retour.",
      },
      'Appearance → Reading & focus: Nono: Quiet hours': {
        name: "Apparence → Lecture et concentration : Nono : Heures calmes",
        text: "Empêche Nono de dire des conseils et des commentaires entre les heures De et À et garde son visage visible. Laissez les deux vides pour le désactiver.",
      },
      'Appearance → Reading & focus: Nono: Corner': {
        name: "Apparence → Lecture et concentration : Nono : Coin",
        text: "Choisit où Nono se place dans la conversation : Bas ou Haut.",
      },
      'Appearance → Reading & focus: Nono: Reset Nono': {
        name: "Apparence → Lecture et concentration : Nono : Réinitialiser Nono",
        text: "Oublie les conseils que Nono a masqués ou utilisés, ce qu’il a déjà dit et où il se place, et remet chaque préférence à son état initial.",
      },
      'Appearance → Reading & focus: Nono: Every tip': {
        name: "Apparence → Lecture et concentration : Nono : Tous les conseils",
        text: "Liste tous les conseils que Nono peut montrer, chacun avec son interrupteur Masquer ce conseil ou Afficher ce conseil. Un conseil masqué n’est plus jamais montré.",
      },
      'Appearance → Reading & focus: Nono: Expressions': {
        name: "Apparence → Lecture et concentration : Nono : Expressions",
        text: "Toutes les expressions que Nono peut faire : Inactif, Curieux, Réflexion, En attente, Terminé, Joyeux, Oups, Triste, Agacé et A quelque chose à dire pour le halo et l’ampoule quand il a un conseil ou une question.",
      },
      'Appearance → Reading & focus: Nono: Moments': {
        name: "Apparence → Lecture et concentration : Nono : Les instants",
        text: "Les huit instants que Nono fait tout seul : Clignement, Sommeil, Clin d’œil, Lecture, Écriture, Vérification, Recherche et Auxiliaire.",
      },
      'Models provider': {
        name: "Fournisseur de modèles",
        text: "Les connexions aux modèles et leurs clés. Chaque connexion ajoute ses modèles au sélecteur de la conversation, où le modèle d’une conversation est choisi. Une clé est stockée sur cet ordinateur et n’est plus jamais affichée en entier ; la remplacer consiste à coller par-dessus le masque.",
      },
      'Tools': {
        name: "Outils",
        text: "Les programmes locaux et serveurs HTTP que l’assistant peut appeler comme outils, chacun activé ou désactivé. Un outil n’atteint que les dossiers et adresses nommés dans sa propre configuration.",
      },
      'Project checks': {
        name: "Vérifications du projet",
        text: "Après que l’assistant a modifié un fichier, il exécute les vérifications déjà définies par votre projet et lit le résultat. Activé par défaut ; désactivez-le dans Paramètres → Outils. Un tour qui modifie du code ne peut pas se terminer comme vérifié sans une vérification récente réussie.",
      },
      'Editor diagnostics': {
        name: 'Diagnostic de l’éditeur',
        text: 'Après que l’assistant a modifié un fichier TypeScript, JavaScript ou Python, l’éditeur le vérifie et affiche les erreurs. Pour Python, il utilise pylsp ou pyright quand l’un est installé. Chaque vérification s’exécute dans un environnement isolé en lecture seule qui peut lire des fichiers mais pas les écrire. Désactivé par défaut ; activez-le dans Paramètres → Outils. Si aucun éditeur n’est trouvé, le tour continue et le signale.',
      },
      'Automatic visual check': {
        name: 'Vérification visuelle automatique',
        text: 'Après que l’assistant a modifié un fichier de style ou de page, Nostroma ouvre la page du projet dans le navigateur et ajoute au tour une image avant et une image après. Il ouvre le fichier index.html à la racine du projet. Désactivé par défaut ; activez-le dans Paramètres → Outils. Si le navigateur ou la page manque, le tour continue et le signale.',
      },
      'Helper worktrees': {
        name: "Arbres de travail des helpers",
      },
      'Helper commits': {
        name: "Commits des helpers",
      },
      'Recommended coding tools': {
        name: "Outils de programmation recommandés",
        text: "Un bouton dans les réglages des outils active les diagnostics de l’éditeur, la vérification visuelle automatique, les arbres de travail des helpers et les commits des helpers, et garde les vérifications du projet activées. Rien n’est désactivé. Chaque interrupteur reste modifiable séparément.",
      },
      'Structured plans': {
        name: "Plans structurés",
        text: "Permet à l’assistant de rédiger et de mettre à jour un plan dans le panneau de plans partagé pendant qu’il travaille. Désactivé par défaut ; activez-le dans Paramètres → Outils. Manuel demande avant de modifier le plan et le mode Plan le refuse.",
      },
      'GitHub: OAuth App client ID': {
        name: "GitHub : ID client de l’application OAuth",
        text: "L’ID client de l’application OAuth enregistrée pour Nostroma. Activez Device Flow dans cette application ; le secret client n’est pas utilisé et n’est jamais stocké. Chaque profil garde sa propre connexion.",
      },
      'Storage': {
        name: "Stockage",
        text: "Où vivent les modèles, les conversations et les fichiers téléchargés, la place qu’ils prennent et comment les déplacer vers un autre dossier ou disque. Changer de dossier ouvre le champ Chemin du dossier et Choisir un dossier ouvre la fenêtre de dossiers du système pour le choisir. Le déplacement copie d’abord et bascule quand la copie est terminée. Sous chaque nom de la liste Modèles téléchargés figure son ID exact de modèle, comme dans la page Modèles.",
      },
      'AppContainer toolchain cache': {
        name: 'Cache des outils AppContainer',
        text: 'Sous Windows, cette partie de Stockage montre les copies de Node et de Python utilisées par les commandes isolées, avec leur taille et le nombre de fichiers. Vérifier le cache relit le cache. Vider le cache demande confirmation, puis supprime les copies ; les commandes d’agent en cours doivent d’abord se terminer, et la commande isolée suivante recrée le cache. Les projets, les conversations et les fichiers de modèles ne sont pas modifiés.',
      },
      'Engine': {
        name: "Moteur",
        text: "Les moteurs installés, leurs backends et la vérification des mises à jour du moteur. Installer pour une autre carte graphique, ou réinstaller après un changement de pilote, se fait ici.",
      },
      'Server': {
        name: "Serveur",
        text: "L’adresse compatible OpenAI et la clé qu’utilisent d’autres applications, le tunnel qui l’expose au-delà de cet ordinateur, et les requêtes servies. L’adresse se copie en un clic ; la clé peut être affichée et remplacée.",
      },
      Phone: {
        name: 'Téléphone',
        text: 'Associe cet ordinateur à l’application Android Nostroma. Démarrez l’association pour afficher un code QR et un code à 6 chiffres ; le téléphone peut ensuite utiliser votre modèle chargé et lire et modifier vos chats ici. Les téléphones connectés apparaissent dans une liste et peuvent être révoqués depuis le même panneau. Gardez l’association active pendant que vous utilisez le téléphone.',
      },
      'App guide': {
        name: 'Guide de l’application',
        text: 'Ouvre ce manuel : une ligne pour chaque écran, bouton et option, avec recherche, sections repliables et Tout développer ou Tout replier. C’est aussi ici que la visite avec Nono peut être rejouée.',
      },
      'About': {
        name: "À propos",
        text: "Affiche le logo Nostroma, qui l’a créée et quand, la version de l’application et la vérification des mises à jour de l’application. Rechercher des mises à jour demande à GitHub la dernière version publiée, et une notification avec un lien Télécharger apparaît lorsqu’une nouvelle version est disponible. La confidentialité est présentée à part avec trois blocs courts : ce qui reste sur cet ordinateur, ce qui n’en sort que si vous choisissez un modèle API ou un tunnel, et ce que gardent les journaux et les outils. Une ligne dans le bloc Confidentialité indique que les mises à jour du moteur se font dans Paramètres > Moteur.",
      },
    },
  },
  profiles: {
    title: "Profils",
    intro: "Plusieurs personnes, ou plusieurs façons de travailler, sur une même installation. Vous les gérez dans Paramètres → Profils ; la barre latérale indique qui travaille maintenant.",
    items: {
      'What a profile holds': {
        name: "Ce que contient un profil",
        text: "Ses propres conversations, espaces de travail, réglages et modèles, dans son propre dossier. Le travail d’un profil n’est pas visible depuis un autre, ce qui le rend utile pour un ordinateur partagé ou pour séparer le travail des projets personnels.",
      },
      'Switching': {
        name: "Changer de profil",
        text: "Choisir un autre profil prend effet au prochain démarrage de Nostroma : l’application le dit quand vous en choisissez un, car les fenêtres ouvertes appartiennent encore au profil actuel.",
      },
      'Password': {
        name: "Mot de passe",
        text: "Un profil peut être protégé par un mot de passe. L’hôte le demande avant de montrer quoi que ce soit, donc le verrou n’est pas un écran que la page pourrait sauter. L’oublier signifie que le profil ne peut plus être ouvert ; il n’y a pas de récupération.",
      },
      'Delete': {
        name: "Supprimer",
        text: "Retirer un profil supprime son dossier avec tout ce qu’il contient. La confirmation nomme le profil et ce qui partira, et seuls les profils créés ici peuvent être supprimés ; celui par défaut ne peut pas l’être.",
      },
    },
  },
};
