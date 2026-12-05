# Session partagée : deux prototypes de parcours

Choix : variante **B, page de salon distincte**, retenue par défaut pour [S10-005](../tickets/S10-005-social-web.md), à confirmer par l'utilisateur. Elle devient la référence de l'interface web tant que l'utilisateur ne choisit pas autrement.

Ces variantes illustrent le même scénario : l'hôte ouvre un salon privé, invite un compte du serveur et les deux modifient une même file. Elles ne fixent ni le contrat HTTP ni le modèle de lecture.

## A. Panneau de la file existante

```text
File d’attente                         [Partager la file]
Salon de Camille · Sam a rejoint       [Gérer les invités]
En lecture    Piste A
À suivre      Piste B · ajoutée par Sam    [Monter] [Descendre] [Retirer]
              Piste C · ajoutée par Camille
                                         [Ajouter un morceau]
```

L'hôte retrouve les contrôles de sa file dans le lecteur. L'invité ouvre le même panneau directement depuis son invitation. Il voit avant d'accepter si le son sera joué chez l'hôte ou aussi sur son appareil. Après un conflit, les deux voient l'ordre confirmé ; la personne dont le déplacement a échoué peut le recommencer.

Cette variante préserve la navigation actuelle, mais il faut distinguer sans ambiguïté la file personnelle de la file partagée. Quitter une session restitue la vue personnelle sans modifier son ordre.

## B. Page de salon distincte

```text
Salon de Camille                        [Quitter]
Membres      Camille (hôte) · Sam (invité)
Lecture      Piste A · état audio expliqué
File         Piste B   [Monter] [Descendre] [Retirer]
             Piste C   [Monter] [Descendre] [Retirer]
                                       [Ajouter un morceau]
```

L'invitation ouvre une page dédiée. Les deux comptes savent quelle file ils modifient. Chez l'hôte, le lecteur signale qu'il lit la file du salon ; chez l'invité, les contrôles audio dépendent de la décision produit. Les raccourcis de la file personnelle ne modifient pas le salon en arrière-plan.

Cette variante sépare mieux les droits et les états, au prix d'un écran de plus. Recommandée pour le premier parcours : la confirmation d'invitation, la révocation et les conflits restent dans un même endroit.

## Consentement pour la fusion de goûts

Dans les deux variantes, rejoindre n'autorise aucun calcul de goûts. L'écran **Fusion de goûts** explique que la sélection peut révéler des préférences. **Autoriser le calcul** est une action distincte. Sans les deux consentements, aucun score ou titre n'est affiché.
