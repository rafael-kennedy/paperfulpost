from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.custody_event_actor import CustodyEventActor
from typing import cast
import datetime

if TYPE_CHECKING:
  from ..models.custody_correction_type_0 import CustodyCorrectionType0
  from ..models.custody_event_details import CustodyEventDetails





T = TypeVar("T", bound="CustodyEvent")



@_attrs_define
class CustodyEvent:
    """ 
        Attributes:
            seq (int): Position in the request's chain, from 1.
            type_ (str):  Example: content.checked.
            created (datetime.datetime):
            actor (CustodyEventActor): account: your key or dashboard; staff: one of our staff; carrier: the mail carrier's
                tracking; system: paperfulpost itself.
            role (None | str): The staff role that acted (receiver, verifier, attester, custodian or admin); null for other
                actors.
            corrects_seq (int | None): For a correction, the seq of the entry it corrects. That entry stays as it was.
            correction (CustodyCorrectionType0 | None):
            details (CustodyEventDetails): IDs, codes and results the entry recorded. Never personal data or scan content;
                hashes only for traceability accounts.
            hash_ (None | str): Traceability accounts only: SHA-256 of prev_hash and the entry (see the receipt verification
                guide).
            prev_hash (None | str):
     """

    seq: int
    type_: str
    created: datetime.datetime
    actor: CustodyEventActor
    role: None | str
    corrects_seq: int | None
    correction: CustodyCorrectionType0 | None
    details: CustodyEventDetails
    hash_: None | str
    prev_hash: None | str
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        from ..models.custody_correction_type_0 import CustodyCorrectionType0 # noqa: PLC0415
        from ..models.custody_event_details import CustodyEventDetails # noqa: PLC0415
        seq = self.seq

        type_ = self.type_

        created = self.created.isoformat()

        actor = self.actor.value

        role: None | str
        role = self.role

        corrects_seq: int | None
        corrects_seq = self.corrects_seq

        correction: dict[str, Any] | None
        if isinstance(self.correction, CustodyCorrectionType0):
            correction = self.correction.to_dict()
        else:
            correction = self.correction

        details = self.details.to_dict()

        hash_: None | str
        hash_ = self.hash_

        prev_hash: None | str
        prev_hash = self.prev_hash


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "seq": seq,
            "type": type_,
            "created": created,
            "actor": actor,
            "role": role,
            "corrects_seq": corrects_seq,
            "correction": correction,
            "details": details,
            "hash": hash_,
            "prev_hash": prev_hash,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.custody_correction_type_0 import CustodyCorrectionType0 # noqa: PLC0415
        from ..models.custody_event_details import CustodyEventDetails # noqa: PLC0415
        d = dict(src_dict)
        seq = d.pop("seq")

        type_ = d.pop("type")

        created = datetime.datetime.fromisoformat(d.pop("created"))




        actor = CustodyEventActor(d.pop("actor"))




        def _parse_role(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        role = _parse_role(d.pop("role"))


        def _parse_corrects_seq(data: object) -> int | None:
            if data is None:
                return data
            return cast(int | None, data)

        corrects_seq = _parse_corrects_seq(d.pop("corrects_seq"))


        def _parse_correction(data: object) -> CustodyCorrectionType0 | None:
            if data is None:
                return data
            try:
                if not isinstance(data, dict):
                    raise TypeError()
                componentsschemas_custody_correction_type_0 = CustodyCorrectionType0.from_dict(data)



                return componentsschemas_custody_correction_type_0
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(CustodyCorrectionType0 | None, data)

        correction = _parse_correction(d.pop("correction"))


        details = CustodyEventDetails.from_dict(d.pop("details"))




        def _parse_hash_(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        hash_ = _parse_hash_(d.pop("hash"))


        def _parse_prev_hash(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        prev_hash = _parse_prev_hash(d.pop("prev_hash"))


        custody_event = cls(
            seq=seq,
            type_=type_,
            created=created,
            actor=actor,
            role=role,
            corrects_seq=corrects_seq,
            correction=correction,
            details=details,
            hash_=hash_,
            prev_hash=prev_hash,
        )


        custody_event.additional_properties = d
        return custody_event

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
