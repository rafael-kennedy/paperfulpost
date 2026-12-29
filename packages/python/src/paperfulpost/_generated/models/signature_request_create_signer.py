from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..types import UNSET, Unset
from typing import cast

if TYPE_CHECKING:
  from ..models.signature_request_create_signer_address import SignatureRequestCreateSignerAddress
  from ..models.signer_coordinates import SignerCoordinates





T = TypeVar("T", bound="SignatureRequestCreateSigner")



@_attrs_define
class SignatureRequestCreateSigner:
    """ 
        Attributes:
            name (str | Unset): Required for mail and mail_with_return_envelope delivery, to address the letter. Optional
                otherwise: the signer signs on paper.
            address (SignatureRequestCreateSignerAddress | Unset): The postal address. Required for mail and
                mail_with_return_envelope delivery. Its city and state are kept with the request until its data is deleted.
            coordinates (SignerCoordinates | Unset):
            email (str | Unset):
     """

    name: str | Unset = UNSET
    address: SignatureRequestCreateSignerAddress | Unset = UNSET
    coordinates: SignerCoordinates | Unset = UNSET
    email: str | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        from ..models.signature_request_create_signer_address import SignatureRequestCreateSignerAddress # noqa: PLC0415
        from ..models.signer_coordinates import SignerCoordinates # noqa: PLC0415
        name = self.name

        address: dict[str, Any] | Unset = UNSET
        if not isinstance(self.address, Unset):
            address = self.address.to_dict()

        coordinates: dict[str, Any] | Unset = UNSET
        if not isinstance(self.coordinates, Unset):
            coordinates = self.coordinates.to_dict()

        email = self.email


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
        })
        if name is not UNSET:
            field_dict["name"] = name
        if address is not UNSET:
            field_dict["address"] = address
        if coordinates is not UNSET:
            field_dict["coordinates"] = coordinates
        if email is not UNSET:
            field_dict["email"] = email

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.signature_request_create_signer_address import SignatureRequestCreateSignerAddress # noqa: PLC0415
        from ..models.signer_coordinates import SignerCoordinates # noqa: PLC0415
        d = dict(src_dict)
        name = d.pop("name", UNSET)

        _address = d.pop("address", UNSET)
        address: SignatureRequestCreateSignerAddress | Unset
        if isinstance(_address,  Unset):
            address = UNSET
        else:
            address = SignatureRequestCreateSignerAddress.from_dict(_address)




        _coordinates = d.pop("coordinates", UNSET)
        coordinates: SignerCoordinates | Unset
        if isinstance(_coordinates,  Unset):
            coordinates = UNSET
        else:
            coordinates = SignerCoordinates.from_dict(_coordinates)




        email = d.pop("email", UNSET)

        signature_request_create_signer = cls(
            name=name,
            address=address,
            coordinates=coordinates,
            email=email,
        )


        signature_request_create_signer.additional_properties = d
        return signature_request_create_signer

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
